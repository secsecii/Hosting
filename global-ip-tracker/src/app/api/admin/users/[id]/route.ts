import type { NextRequest } from "next/server";
import { ApiError, ok, parseJson } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireAdminAccess } from "@/lib/admin-auth";
import { prisma } from "@/lib/prisma";
import { changePlan, grantCredits } from "@/lib/billing";
import { PLANS } from "@/lib/plans";
import { auditIp, writeAuditLog } from "@/lib/audit";
import { adminUserPatchSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Context = { params: { id: string } };

const DETAIL_SELECT = {
  id: true,
  email: true,
  nickname: true,
  role: true,
  plan: true,
  credits: true,
  dailyLimit: true,
  usedToday: true,
  usageDate: true,
  isSuspended: true,
  blocked: true,
  emailVerified: true,
  planUpdatedAt: true,
  premiumSince: true,
  premiumExpiresAt: true,
  isVip: true,
  isVerified: true,
  adminNote: true,
  lastIp: true,
  lastUserAgent: true,
  image: true,
  createdAt: true,
  lastLoginAt: true,
  _count: { select: { memberships: true, messages: true, creditTx: true } },
} as const;

/**
 * GET /api/admin/users/[id]
 * Full inspector payload: profile, credits, IP/geo lookup history, geofences,
 * waypoints, group memberships and the account's audit trail.
 */
export const GET = withApi("/api/admin/users/[id]", async (_request: NextRequest, context: Context) => {
  await requireAdminAccess();
  const user = await prisma.user.findUnique({ where: { id: context.params.id }, select: DETAIL_SELECT });
  if (!user) throw new ApiError(404, "사용자를 찾을 수 없습니다.", "USER_NOT_FOUND");

  const [transactions, lookups, geofences, waypoints, memberships, auditTrail, lookupCount] = await Promise.all([
    prisma.creditTransaction.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: "desc" },
      take: 60,
      select: {
        id: true,
        amount: true,
        balanceAfter: true,
        reason: true,
        plan: true,
        note: true,
        createdAt: true,
        actor: { select: { nickname: true } },
      },
    }),
    prisma.lookupLog.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: "desc" },
      take: 60,
    }),
    prisma.geofence.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: { id: true, name: true, latitude: true, longitude: true, radiusM: true, active: true, createdAt: true },
    }),
    prisma.waypoint.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: { id: true, name: true, latitude: true, longitude: true, note: true, createdAt: true },
    }),
    prisma.groupMember.findMany({
      where: { userId: user.id },
      orderBy: { joinedAt: "desc" },
      take: 50,
      select: {
        role: true,
        joinedAt: true,
        group: { select: { id: true, name: true, inviteCode: true, _count: { select: { members: true } } } },
      },
    }),
    prisma.adminAuditLog.findMany({
      where: { OR: [{ targetId: user.id }, { actorId: user.id }] },
      orderBy: { createdAt: "desc" },
      take: 40,
      select: {
        id: true,
        actorEmail: true,
        action: true,
        targetType: true,
        targetId: true,
        targetLabel: true,
        note: true,
        ip: true,
        before: true,
        after: true,
        createdAt: true,
      },
    }),
    prisma.lookupLog.count({ where: { userId: user.id } }),
  ]);

  return ok({
    user: {
      ...user,
      recentTransactions: transactions,
      lookups,
      geofences,
      waypoints,
      groups: memberships.map((row) => ({
        id: row.group.id,
        name: row.group.name,
        inviteCode: row.group.inviteCode,
        role: row.role,
        memberCount: row.group._count.members,
        joinedAt: row.joinedAt,
      })),
      auditTrail,
      totals: {
        lookups: lookupCount,
        geofences: geofences.length,
        waypoints: waypoints.length,
        groups: memberships.length,
        auditEvents: auditTrail.length,
      },
    },
  });
});

/**
 * PATCH /api/admin/users/[id]
 *
 * One endpoint for every per-account control:
 *   plan / premiumDays / premiumExpiresAt  → grant, upgrade, downgrade, revoke
 *   credits / creditDelta                  → ledgered balance changes
 *   dailyLimit, resetUsage                 → daily IP quota (v3.1.0)
 *   isSuspended, blocked, role, emailVerified
 *   isVip, isVerified, adminNote           → badges and private memo
 *
 * Every change is written to `AdminAuditLog` with a before/after snapshot.
 */
export const PATCH = withApi("/api/admin/users/[id]", async (request: NextRequest, context: Context) => {
  const admin = await requireAdminAccess();
  const body = await parseJson(request, adminUserPatchSchema);
  const targetId = context.params.id;

  if (admin.id && targetId === admin.id && body.role === "USER") {
    throw new ApiError(400, "자신의 관리자 권한은 해제할 수 없습니다.", "SELF_DEMOTE");
  }
  if (admin.id && targetId === admin.id && (body.blocked === true || body.isSuspended === true)) {
    throw new ApiError(400, "자신의 계정은 차단/정지할 수 없습니다.", "SELF_BLOCK");
  }

  const before = await prisma.user.findUnique({ where: { id: targetId }, select: DETAIL_SELECT });
  if (!before) throw new ApiError(404, "사용자를 찾을 수 없습니다.", "USER_NOT_FOUND");

  // 1) plan change first: it also sets the plan's daily limit and premium flags.
  let planResult: { plan: string; credits: number; dailyLimit: number; bonus: number } | null = null;
  if (body.plan && body.plan !== before.plan) {
    planResult = await changePlan({
      userId: targetId,
      plan: body.plan,
      actorId: admin.id,
      note: body.note ?? `관리자 ${admin.nickname} 플랜 변경`,
      // Admin changes do not mint the self-service plan bonus.
      applyBonus: false,
    });
  }

  // 2) premium expiry (days from now, 0 = lifetime, or an explicit timestamp).
  let premiumExpiresAt: Date | null | undefined;
  if (body.premiumExpiresAt !== undefined) {
    premiumExpiresAt = body.premiumExpiresAt === null ? null : new Date(body.premiumExpiresAt);
  } else if (typeof body.premiumDays === "number") {
    premiumExpiresAt = body.premiumDays === 0 ? null : new Date(Date.now() + body.premiumDays * 24 * 60 * 60_000);
  }
  const targetPlan = body.plan ?? before.plan;
  if (targetPlan === "FREE") premiumExpiresAt = null;

  // 3) credit balance: absolute set or delta, both booked in the ledger.
  let creditsResult: { credits: number; balanceAfter: number } | null = null;
  const currentCredits = planResult?.credits ?? before.credits;
  if (typeof body.credits === "number") {
    const delta = body.credits - currentCredits;
    if (delta !== 0) {
      creditsResult = await grantCredits({
        userId: targetId,
        amount: delta,
        reason: delta > 0 ? "ADMIN_GRANT" : "ADMIN_DEDUCT",
        note: body.note ?? `관리자 ${admin.nickname} 잔액 조정`,
        actorId: admin.id,
        plan: (body.plan ?? before.plan) as never,
      });
    }
  } else if (typeof body.creditDelta === "number" && body.creditDelta !== 0) {
    creditsResult = await grantCredits({
      userId: targetId,
      amount: body.creditDelta,
      reason: body.creditDelta > 0 ? "ADMIN_GRANT" : "ADMIN_DEDUCT",
      note: body.note ?? `관리자 ${admin.nickname} 크레딧 ${body.creditDelta > 0 ? "지급" : "차감"}`,
      actorId: admin.id,
      plan: (body.plan ?? before.plan) as never,
    });
  }

  // 4) remaining scalar fields.
  const updated = await prisma.user.update({
    where: { id: targetId },
    data: {
      ...(body.role ? { role: body.role } : {}),
      ...(typeof body.blocked === "boolean" ? { blocked: body.blocked } : {}),
      ...(typeof body.isSuspended === "boolean" ? { isSuspended: body.isSuspended } : {}),
      ...(typeof body.dailyLimit === "number" ? { dailyLimit: body.dailyLimit } : {}),
      // v3.1.0 — let the admin reset today's IP-tracking counter ("한도 초기화").
      ...(body.resetUsage === true ? { usedToday: 0, usageDate: new Date() } : {}),
      ...(typeof body.isVip === "boolean" ? { isVip: body.isVip } : {}),
      ...(typeof body.isVerified === "boolean" ? { isVerified: body.isVerified } : {}),
      ...(typeof body.adminNote === "string" ? { adminNote: body.adminNote || null } : {}),
      ...(premiumExpiresAt !== undefined
        ? {
            premiumExpiresAt,
            ...(premiumExpiresAt ? { premiumSince: before.premiumSince ?? new Date() } : {}),
          }
        : {}),
      ...(typeof body.emailVerified === "boolean"
        ? { emailVerified: body.emailVerified ? new Date() : null }
        : {}),
    },
    select: DETAIL_SELECT,
  });

  const changed = {
    plan: updated.plan !== before.plan ? { from: before.plan, to: updated.plan } : undefined,
    role: updated.role !== before.role ? { from: before.role, to: updated.role } : undefined,
    credits: creditsResult ? { from: before.credits, to: updated.credits } : undefined,
    dailyLimit: updated.dailyLimit !== before.dailyLimit ? { from: before.dailyLimit, to: updated.dailyLimit } : undefined,
    usedToday: body.resetUsage === true ? { from: before.usedToday, to: 0 } : undefined,
    isSuspended: updated.isSuspended !== before.isSuspended ? { from: before.isSuspended, to: updated.isSuspended } : undefined,
    blocked: updated.blocked !== before.blocked ? { from: before.blocked, to: updated.blocked } : undefined,
    isVip: updated.isVip !== before.isVip ? { from: before.isVip, to: updated.isVip } : undefined,
    isVerified:
      updated.isVerified !== before.isVerified ? { from: before.isVerified, to: updated.isVerified } : undefined,
    premiumExpiresAt:
      updated.premiumExpiresAt?.toISOString() !== before.premiumExpiresAt?.toISOString()
        ? { from: before.premiumExpiresAt?.toISOString() ?? null, to: updated.premiumExpiresAt?.toISOString() ?? null }
        : undefined,
    adminNote: updated.adminNote !== before.adminNote ? { from: before.adminNote, to: updated.adminNote } : undefined,
    emailVerified:
      updated.emailVerified?.toISOString() !== before.emailVerified?.toISOString()
        ? { from: before.emailVerified?.toISOString() ?? null, to: updated.emailVerified?.toISOString() ?? null }
        : undefined,
  };

  const actions = Object.entries(changed)
    .filter(([, value]) => Boolean(value))
    .map(([key]) => key);

  if (actions.length > 0) {
    await writeAuditLog(admin, {
      action: `USER_${actions.map((item) => item.toUpperCase()).join("_")}`,
      targetType: "USER",
      targetId: updated.id,
      targetLabel: `${updated.nickname} <${updated.email}>`,
      before: {
        plan: before.plan,
        role: before.role,
        credits: before.credits,
        dailyLimit: before.dailyLimit,
        isSuspended: before.isSuspended,
        blocked: before.blocked,
        isVip: before.isVip,
        premiumExpiresAt: before.premiumExpiresAt?.toISOString() ?? null,
      },
      after: {
        plan: updated.plan,
        role: updated.role,
        credits: updated.credits,
        dailyLimit: updated.dailyLimit,
        isSuspended: updated.isSuspended,
        blocked: updated.blocked,
        isVip: updated.isVip,
        premiumExpiresAt: updated.premiumExpiresAt?.toISOString() ?? null,
      },
      note: body.note ?? null,
      ip: auditIp(request.headers),
    });
  }

  return ok({
    user: updated,
    changed,
    planBonus: planResult?.bonus ?? 0,
    planName: PLANS[updated.plan].name,
    premiumExpiresAt: updated.premiumExpiresAt?.toISOString() ?? null,
    message: actions.length > 0 ? `변경 완료: ${actions.join(", ")}` : "변경된 항목이 없습니다.",
  });
});

/** DELETE /api/admin/users/[id] — removes the account; the audit entry survives. */
export const DELETE = withApi("/api/admin/users/[id]", async (request: NextRequest, context: Context) => {
  const admin = await requireAdminAccess();
  if (admin.id && context.params.id === admin.id) {
    throw new ApiError(400, "자신의 계정은 삭제할 수 없습니다.", "SELF_DELETE");
  }
  const target = await prisma.user.findUnique({
    where: { id: context.params.id },
    select: { id: true, email: true, nickname: true, plan: true, credits: true },
  });
  if (!target) throw new ApiError(404, "사용자를 찾을 수 없습니다.", "USER_NOT_FOUND");

  await writeAuditLog(admin, {
    action: "USER_DELETED",
    targetType: "USER",
    targetId: target.id,
    targetLabel: `${target.nickname} <${target.email}>`,
    before: { plan: target.plan, credits: target.credits },
    note: "계정 및 관련 데이터 삭제",
    ip: auditIp(request.headers),
  });

  await prisma.user.delete({ where: { id: target.id } });
  return ok({ deleted: true });
});
