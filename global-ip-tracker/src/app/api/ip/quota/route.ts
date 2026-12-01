import type { NextRequest } from "next/server";
import { ok } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { resolveAccess } from "@/lib/access";
import { readQuota } from "@/lib/quota";
import { DAILY_IP_QUOTA } from "@/lib/plans";
import { entryState } from "@/lib/site-access";

export const dynamic = "force-dynamic";

/**
 * GET /api/ip/quota — v3.1.0
 *
 * The daily IP-tracking allowance for whoever is asking: `오늘 IP 추적: N / 10회`
 * for FREE (and approved visitors), `N / 30회 · 프리미엄` for a premium account or
 * a ticket an admin approved with premium. Used by the header pill and the
 * dashboard HUD; spending happens in /api/ip/analyze and /api/ip/batch.
 */
export const GET = withApi("/api/ip/quota", async (_request: NextRequest) => {
  const access = await resolveAccess();
  const [quota, entry] = await Promise.all([readQuota(access), entryState().catch(() => null)]);

  return ok({
    ...quota,
    plan: access.plan,
    isGuest: access.isGuest,
    approved: entry?.approved ?? false,
    approvedTicket: entry?.ticketId ?? null,
    limits: { free: DAILY_IP_QUOTA.FREE, premium: DAILY_IP_QUOTA.PREMIUM },
    upgradeHint:
      quota.premium || quota.remainingToday > 0
        ? null
        : `오늘 IP 추적 한도(${quota.dailyLimit}회)를 모두 사용했어요. 프리미엄(30회) 또는 관리자 승인이 필요해요.`,
  });
});
