import type { NextRequest } from "next/server";
import { ApiError, ok, parseJson } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { changePlan, grantCredits } from "@/lib/billing";
import { findPromo } from "@/lib/promos";
import { promoRedeemSchema } from "@/lib/validation";
import { PLANS } from "@/lib/plans";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/**
 * POST /api/billing/redeem  { code }
 *
 * Redeems a promo/gift code for the signed-in account: optional plan upgrade
 * with a duration, plus bonus credits. One redemption per account per code.
 */
export const POST = withApi("/api/billing/redeem", async (request: NextRequest) => {
  const user = await requireUser();
  const limit = rateLimit(`promo:${user.id}`, 6, 60_000);
  if (!limit.allowed) throw new ApiError(429, "코드 입력 시도가 너무 많습니다. 잠시 후 다시 시도하세요.", "RATE_LIMITED");

  const { code } = await parseJson(request, promoRedeemSchema);
  const promo = await findPromo(code);
  if (!promo) throw new ApiError(404, "사용할 수 없는 코드입니다.", "PROMO_NOT_FOUND");
  if (!promo.active) throw new ApiError(410, "종료된 코드입니다.", "PROMO_INACTIVE");
  if (promo.expiresAt && promo.expiresAt.getTime() < Date.now()) {
    throw new ApiError(410, "유효 기간이 지난 코드입니다.", "PROMO_EXPIRED");
  }
  if (promo.maxUses > 0 && promo.uses >= promo.maxUses) {
    throw new ApiError(410, "사용 한도가 모두 소진된 코드입니다.", "PROMO_EXHAUSTED");
  }

  const already = await prisma.promoRedemption.findUnique({
    where: { promoId_userId: { promoId: promo.id, userId: user.id } },
    select: { id: true },
  });
  if (already) throw new ApiError(409, "이미 사용한 코드입니다.", "PROMO_ALREADY_USED");

  let creditsGranted = 0;
  let balanceAfter = 0;
  let premiumUntil: Date | null = null;

  if (promo.credits > 0) {
    const granted = await grantCredits({
      userId: user.id,
      amount: promo.credits,
      reason: "PURCHASE",
      note: `프로모 코드 ${promo.code}`,
      plan: promo.plan ?? undefined,
    });
    creditsGranted = promo.credits;
    balanceAfter = granted.balanceAfter;
  } else {
    const row = await prisma.user.findUnique({ where: { id: user.id }, select: { credits: true } });
    balanceAfter = row?.credits ?? 0;
  }

  if (promo.plan && promo.plan !== "FREE") {
    await changePlan({
      userId: user.id,
      plan: promo.plan,
      note: `프로모 코드 ${promo.code}`,
      applyBonus: false,
    });
    premiumUntil = promo.durationDays === 0 ? null : new Date(Date.now() + promo.durationDays * 24 * 60 * 60_000);
    await prisma.user.update({
      where: { id: user.id },
      data: { premiumSince: new Date(), premiumExpiresAt: premiumUntil },
    });
  }

  await prisma.$transaction([
    prisma.promoRedemption.create({
      data: { promoId: promo.id, userId: user.id, credits: promo.credits, plan: promo.plan ?? undefined },
    }),
    prisma.promoCode.update({ where: { id: promo.id }, data: { uses: { increment: 1 } } }),
  ]);

  return ok({
    code: promo.code,
    credits: creditsGranted,
    plan: promo.plan,
    premiumUntil: premiumUntil?.toISOString() ?? null,
    balanceAfter,
    message: [
      promo.plan ? `${PLANS[promo.plan].name} ${promo.durationDays === 0 ? "평생" : `${promo.durationDays}일`}` : null,
      promo.credits > 0 ? `+${promo.credits.toLocaleString("ko-KR")} 크레딧` : null,
    ]
      .filter(Boolean)
      .join(" · ") + " 적용 완료",
  });
});
