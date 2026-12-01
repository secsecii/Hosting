import type { NextRequest } from "next/server";
import { ok } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireUser } from "@/lib/session";
import { getBillingSnapshot, recentTransactions } from "@/lib/billing";
import {
  CREDIT_COST_PER_LOOKUP,
  CREDIT_PACKS,
  DAILY_IP_QUOTA,
  PLANS,
  PLAN_ORDER,
  quotaLabel,
} from "@/lib/plans";

export const dynamic = "force-dynamic";

/**
 * GET /api/billing/status
 * Plan, credit balance, daily quota and the latest ledger rows for the credit centre.
 *
 * v3.1.0 adds `quota` — the same daily IP-tracking numbers the HUD and the header
 * show (`오늘 IP 추적: N / 10회`, premium: `N / 30회 · 프리미엄`).
 */
export const GET = withApi("/api/billing/status", async (_request: NextRequest) => {
  const user = await requireUser();
  const [snapshot, transactions] = await Promise.all([
    getBillingSnapshot(user.id),
    recentTransactions(user.id, 20),
  ]);

  const premium = snapshot.plan !== "FREE";
  return ok({
    ...snapshot,
    quota: {
      dailyLimit: snapshot.dailyLimit,
      usedToday: snapshot.usedToday,
      remainingToday: snapshot.remainingToday,
      premium,
      label: quotaLabel(snapshot.usedToday, snapshot.dailyLimit, premium),
      limits: { free: DAILY_IP_QUOTA.FREE, premium: DAILY_IP_QUOTA.PREMIUM },
    },
    transactions,
    catalog: {
      plans: PLAN_ORDER.map((id) => PLANS[id]),
      packs: CREDIT_PACKS,
      costPerLookup: CREDIT_COST_PER_LOOKUP,
    },
    generatedAt: new Date().toISOString(),
  });
});
