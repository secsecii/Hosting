import type { NextRequest } from "next/server";
import { ok } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireUser } from "@/lib/session";
import { getBillingSnapshot, recentTransactions } from "@/lib/billing";
import { CREDIT_PACKS, PLANS, PLAN_ORDER, CREDIT_COST_PER_LOOKUP } from "@/lib/plans";

export const dynamic = "force-dynamic";

/**
 * GET /api/billing/status
 * Plan, credit balance, daily quota and the latest ledger rows for the credit centre.
 */
export const GET = withApi("/api/billing/status", async (_request: NextRequest) => {
  const user = await requireUser();
  const [snapshot, transactions] = await Promise.all([
    getBillingSnapshot(user.id),
    recentTransactions(user.id, 20),
  ]);

  return ok({
    ...snapshot,
    transactions,
    catalog: {
      plans: PLAN_ORDER.map((id) => PLANS[id]),
      packs: CREDIT_PACKS,
      costPerLookup: CREDIT_COST_PER_LOOKUP,
    },
    generatedAt: new Date().toISOString(),
  });
});
