import type { NextRequest } from "next/server";
import { ok } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { getSessionUser } from "@/lib/session";
import { recentLookups } from "@/lib/lookups";

export const dynamic = "force-dynamic";

/**
 * GET /api/ip/history?limit=30
 * The signed-in user's own lookup history (with 동/읍/면 names when resolved).
 * Returns an empty list for guests instead of failing.
 */
export const GET = withApi("/api/ip/history", async (request: NextRequest) => {
  const url = new URL(request.url);
  const take = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? 30)));
  let user = null;
  try {
    user = await getSessionUser();
  } catch {
    user = null;
  }
  if (!user) return ok({ lookups: [], total: 0, guest: true });
  try {
    const lookups = await recentLookups(user.id, take);
    return ok({ lookups, total: lookups.length, guest: false });
  } catch {
    return ok({ lookups: [], total: 0, guest: false, database: false });
  }
});
