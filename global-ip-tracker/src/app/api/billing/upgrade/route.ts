import type { NextRequest } from "next/server";
import { ApiError, ok, parseJson } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireUser } from "@/lib/session";
import { changePlan, getBillingSnapshot, recentTransactions } from "@/lib/billing";
import { PLANS } from "@/lib/plans";
import { rateLimit } from "@/lib/rate-limit";
import { planUpgradeSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

/**
 * POST /api/billing/upgrade
 * Switches the caller's plan. The one-off plan bonus is booked once per plan,
 * the daily limit follows the catalogue, and previous bonuses are never farmable.
 */
export const POST = withApi("/api/billing/upgrade", async (request: NextRequest) => {
  const user = await requireUser();
  const limit = rateLimit(`upgrade:${user.id}`, 10, 60_000);
  if (!limit.allowed) {
    throw new ApiError(429, "플랜 변경 요청이 너무 많습니다. 잠시 후 다시 시도하세요.", "RATE_LIMITED");
  }

  const { plan } = await parseJson(request, planUpgradeSchema);
  const definition = PLANS[plan];
  const current = await getBillingSnapshot(user.id);
  if (current.plan === plan) {
    throw new ApiError(409, `이미 ${definition.name} 플랜을 사용 중입니다.`, "PLAN_UNCHANGED");
  }
  if (current.isSuspended) {
    throw new ApiError(403, "정지된 계정은 플랜을 변경할 수 없습니다.", "ACCOUNT_SUSPENDED");
  }

  const result = await changePlan({ userId: user.id, plan, applyBonus: true });
  const [snapshot, transactions] = await Promise.all([
    getBillingSnapshot(user.id),
    recentTransactions(user.id, 20),
  ]);

  return ok({
    ...result,
    snapshot,
    transactions,
    message:
      result.bonus > 0
        ? `${definition.name} 플랜으로 변경되었습니다. 보너스 +${result.bonus.toLocaleString("ko-KR")} 크레딧이 지급되었습니다.`
        : `${definition.name} 플랜으로 변경되었습니다. (이미 지급된 플랜 보너스는 다시 지급되지 않습니다)`,
  });
});
