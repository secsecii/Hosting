import type { NextRequest } from "next/server";
import { ApiError, ok, parseJson } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireAdminAccess } from "@/lib/admin-auth";
import { prisma } from "@/lib/prisma";
import { changePlan } from "@/lib/billing";
import { PLANS } from "@/lib/plans";
import { auditIp, writeAuditLog } from "@/lib/audit";
import { adminBulkPremiumSchema } from "@/lib/validation";
import type { Prisma } from "@prisma/client";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/premium — grant (or revoke) Premium for a filtered audience.
 *
 * Body: { plan, durationDays (0 = lifetime), filterPlan?, role?, status?, note? }
 * Each account is updated with the plan, its daily limit and the expiry, then a
 * single audit row records the audience and the exact terms.
 */
export const POST = withApi("/api/admin/premium", async (request: NextRequest) => {
  const admin = await requireAdminAccess();
  const body = await parseJson(request, adminBulkPremiumSchema);

  const where: Prisma.UserWhereInput = {
    ...(body.filterPlan && body.filterPlan !== "ALL" ? { plan: body.filterPlan } : {}),
    ...(body.role && body.role !== "ALL" ? { role: body.role } : {}),
    ...(body.status === "active" ? { isSuspended: false, blocked: false } : {}),
    ...(body.status === "suspended" ? { isSuspended: true } : {}),
    ...(body.status === "unverified" ? { emailVerified: null } : {}),
  };

  const users = await prisma.user.findMany({
    where,
    select: { id: true, nickname: true, email: true, plan: true },
    take: 500,
  });
  if (users.length === 0) {
    throw new ApiError(404, "조건에 맞는 사용자가 없습니다.", "NO_RECIPIENTS");
  }

  const expiresAt = body.plan === "FREE" || body.durationDays === 0 ? null : new Date(Date.now() + body.durationDays * 24 * 60 * 60_000);
  let affected = 0;
  const failures: string[] = [];

  for (const user of users) {
    try {
      if (user.plan !== body.plan) {
        await changePlan({
          userId: user.id,
          plan: body.plan,
          actorId: admin.id,
          note: body.note ?? `관리자 일괄 ${PLANS[body.plan].name} 부여`,
          applyBonus: false,
        });
      }
      await prisma.user.update({
        where: { id: user.id },
        data: {
          plan: body.plan,
          dailyLimit: PLANS[body.plan].dailyLimit,
          ...(body.plan === "FREE"
            ? { premiumSince: null, premiumExpiresAt: null }
            : { premiumSince: new Date(), premiumExpiresAt: expiresAt }),
        },
      });
      affected += 1;
    } catch (error) {
      failures.push(user.id);
      // eslint-disable-next-line no-console
      console.error("[admin:premium] update failed", user.id, error);
    }
  }

  await writeAuditLog(admin, {
    action: body.plan === "FREE" ? "PREMIUM_BULK_REVOKE" : "PREMIUM_BULK_GRANT",
    targetType: "SYSTEM",
    targetId: null,
    targetLabel: `${affected} accounts → ${PLANS[body.plan].name}`,
    after: {
      plan: body.plan,
      durationDays: body.durationDays,
      premiumExpiresAt: expiresAt?.toISOString() ?? null,
      filterPlan: body.filterPlan ?? "ALL",
      role: body.role ?? "ALL",
      status: body.status ?? "ALL",
    },
    note: body.note ?? null,
    ip: auditIp(request.headers),
  });

  return ok({
    affected,
    failures: failures.length,
    plan: body.plan,
    planName: PLANS[body.plan].name,
    premiumExpiresAt: expiresAt?.toISOString() ?? null,
    durationDays: body.durationDays,
    scope: { filterPlan: body.filterPlan ?? "ALL", role: body.role ?? "ALL", status: body.status ?? "ALL" },
    message:
      body.plan === "FREE"
        ? `${affected}개 계정의 프리미엄을 해제했습니다.`
        : `${affected}개 계정에 ${PLANS[body.plan].name}을(를) 부여했습니다. (${body.durationDays === 0 ? "평생" : `${body.durationDays}일`})`,
  });
});
