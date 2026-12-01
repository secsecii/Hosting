import type { NextRequest } from "next/server";
import { ApiError, ok, parseJson } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireAdminAccess } from "@/lib/admin-auth";
import { prisma } from "@/lib/prisma";
import { grantCredits } from "@/lib/billing";
import { PLANS, PLAN_ORDER } from "@/lib/plans";
import { auditIp, writeAuditLog } from "@/lib/audit";
import { adminBulkCreditSchema } from "@/lib/validation";
import type { Prisma } from "@prisma/client";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/credits — premium & credit overview.
 *   plans:        users and credit balance per plan
 *   totals:       issued/spent credits over the last 30 days
 *   transactions: latest ledger rows with the account they belong to
 */
export const GET = withApi("/api/admin/credits", async (request: NextRequest) => {
  await requireAdminAccess();
  const url = new URL(request.url);
  const take = Math.min(100, Math.max(5, Number(url.searchParams.get("limit") ?? 30)));
  const since = new Date(Date.now() - 30 * 24 * 60 * 60_000);

  const [grouped, totals, issued, spent, suspended, transactions] = await Promise.all([
    prisma.user.groupBy({ by: ["plan"], _count: { _all: true }, _sum: { credits: true } }),
    prisma.user.aggregate({ _count: { _all: true }, _sum: { credits: true } }),
    prisma.creditTransaction.aggregate({ where: { createdAt: { gte: since }, amount: { gt: 0 } }, _sum: { amount: true } }),
    prisma.creditTransaction.aggregate({ where: { createdAt: { gte: since }, amount: { lt: 0 } }, _sum: { amount: true } }),
    prisma.user.count({ where: { isSuspended: true } }),
    prisma.creditTransaction.findMany({
      orderBy: { createdAt: "desc" },
      take,
      select: {
        id: true,
        amount: true,
        balanceAfter: true,
        reason: true,
        plan: true,
        note: true,
        createdAt: true,
        actor: { select: { nickname: true } },
        user: { select: { id: true, nickname: true, email: true } },
      },
    }),
  ]);

  const byPlan = new Map(grouped.map((row) => [row.plan, row]));
  const plans = PLAN_ORDER.map((plan) => ({
    plan,
    name: PLANS[plan].name,
    users: byPlan.get(plan)?._count._all ?? 0,
    credits: byPlan.get(plan)?._sum.credits ?? 0,
    dailyLimit: PLANS[plan].dailyLimit,
    batchLimit: PLANS[plan].batchLimit,
  }));

  return ok({
    plans,
    totals: {
      users: totals._count._all,
      credits: totals._sum.credits ?? 0,
      issued30d: issued._sum.amount ?? 0,
      spent30d: Math.abs(spent._sum.amount ?? 0),
      suspended,
      proUsers: byPlan.get("PRO")?._count._all ?? 0,
      premiumUsers: byPlan.get("PREMIUM_PLUS")?._count._all ?? 0,
    },
    transactions,
    generatedAt: new Date().toISOString(),
  });
});

/**
 * POST /api/admin/credits — one bulk bonus for a filtered audience.
 * Body: { amount, plan?: ALL|FREE|PRO|PREMIUM_PLUS, role?: ALL|USER|ADMIN, suspendedOnly?, note? }
 * Each recipient gets its own ledger row so the grant is traceable per account.
 */
export const POST = withApi("/api/admin/credits", async (request: NextRequest) => {
  const admin = await requireAdminAccess();
  const body = await parseJson(request, adminBulkCreditSchema);

  const where: Prisma.UserWhereInput = {
    ...(body.plan && body.plan !== "ALL" ? { plan: body.plan } : {}),
    ...(body.role && body.role !== "ALL" ? { role: body.role } : {}),
    ...(body.suspendedOnly ? { isSuspended: true } : {}),
  };

  const users = await prisma.user.findMany({ where, select: { id: true, nickname: true, email: true }, take: 500 });
  if (users.length === 0) {
    throw new ApiError(404, "조건에 맞는 사용자가 없습니다.", "NO_RECIPIENTS");
  }

  let affected = 0;
  let granted = 0;
  const failures: string[] = [];
  for (const user of users) {
    try {
      await grantCredits({
        userId: user.id,
        amount: body.amount,
        reason: "ADMIN_GRANT",
        note: body.note ?? `관리자 일괄 보너스 (+${body.amount})`,
        actorId: admin.id,
      });
      affected += 1;
      granted += body.amount;
    } catch (error) {
      failures.push(user.id);
      // eslint-disable-next-line no-console
      console.error("[admin:credits] grant failed", user.id, error);
    }
  }

  await writeAuditLog(admin, {
    action: "CREDITS_BULK_GRANT",
    targetType: "SYSTEM",
    targetId: null,
    targetLabel: `${affected} accounts`,
    after: { amount: body.amount, plan: body.plan ?? "ALL", role: body.role ?? "ALL", suspendedOnly: body.suspendedOnly ?? false },
    note: body.note ?? null,
    ip: auditIp(request.headers),
  });

  return ok({
    affected,
    granted,
    failures: failures.length,
    scope: { plan: body.plan ?? "ALL", role: body.role ?? "ALL", suspendedOnly: body.suspendedOnly ?? false },
    message: `${affected}개 계정에 ${body.amount.toLocaleString("ko-KR")} 크레딧을 지급했습니다.`,
  });
});
