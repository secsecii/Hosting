import type { NextRequest } from "next/server";
import { ApiError, ok, parseJson } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireUser } from "@/lib/session";
import { getBillingSnapshot, grantCredits, recentTransactions } from "@/lib/billing";
import { CREDIT_PACKS } from "@/lib/plans";
import { rateLimit } from "@/lib/rate-limit";
import { creditPurchaseSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

/**
 * POST /api/billing/credits
 * Simulated credit top-up. No payment provider is charged: the pack price is shown
 * in the UI, and the balance is credited immediately for testing/demo purposes.
 */
export const POST = withApi("/api/billing/credits", async (request: NextRequest) => {
  const user = await requireUser();
  const limit = rateLimit(`credits:${user.id}`, 10, 60_000);
  if (!limit.allowed) {
    throw new ApiError(429, "충전 요청이 너무 많습니다. 잠시 후 다시 시도하세요.", "RATE_LIMITED");
  }

  const { packId } = await parseJson(request, creditPurchaseSchema);
  const pack = CREDIT_PACKS.find((item) => item.id === packId);
  if (!pack) throw new ApiError(404, "존재하지 않는 충전 상품입니다.", "PACK_NOT_FOUND");

  const total = pack.credits + pack.bonus;
  const result = await grantCredits({
    userId: user.id,
    amount: total,
    reason: "PURCHASE",
    note: `${pack.label} 팩 · ${pack.credits.toLocaleString("ko-KR")}${pack.bonus > 0 ? ` (+보너스 ${pack.bonus})` : ""}`,
  });

  const [snapshot, transactions] = await Promise.all([
    getBillingSnapshot(user.id),
    recentTransactions(user.id, 20),
  ]);

  return ok({
    credited: total,
    balance: result.balanceAfter,
    pack,
    snapshot,
    transactions,
    message: `${total.toLocaleString("ko-KR")} 크레딧이 충전되었습니다. (데모 결제 · ₩${pack.priceKrw.toLocaleString("ko-KR")})`,
  });
});
