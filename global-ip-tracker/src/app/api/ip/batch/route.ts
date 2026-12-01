import type { NextRequest } from "next/server";
import { isIP } from "node:net";
import { ApiError, ok, parseJson } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { batchAnalyzeSchema } from "@/lib/validation";
import { lookupIp, normalizePseudoIp, type IpLookup } from "@/lib/ip";
import { resolveAccess } from "@/lib/access";
import { consumeLookups, grantCredits, type BillingSnapshot } from "@/lib/billing";
import { haversineMeters } from "@/lib/geo";
import { rateLimit } from "@/lib/rate-limit";
import { reverseGeocode } from "@/lib/reverse-geocode";
import { logLookup } from "@/lib/lookups";
import type { GeoHierarchy } from "@/types";

export const dynamic = "force-dynamic";

/** Lookups run at most this many at a time so free providers are not hammered. */
const CONCURRENCY = 6;
/** Whole-request budget; anything unfinished is returned as a per-target error. */
const BATCH_BUDGET_MS = 22_000;

interface TargetResult {
  ip: string;
  record: IpLookup | null;
  error: string | null;
}

async function mapWithConcurrency<T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index]);
    }
  });
  await Promise.all(runners);
  return results;
}

function withDeadline<T>(promise: Promise<T>, deadline: number, fallback: T): Promise<T> {
  const remaining = Math.max(0, deadline - Date.now());
  return new Promise<T>((resolve) => {
    const timer = setTimeout(() => resolve(fallback), remaining);
    promise
      .then((value) => resolve(value))
      .catch(() => resolve(fallback))
      .finally(() => clearTimeout(timer));
  });
}

/**
 * POST /api/ip/batch
 * Analyses several IPs in one request: geo/ISP/ASN/risk for each, plus the
 * great-circle distance matrix between the resolved locations.
 *
 * Quota (v2): the plan's batch limit caps the list length; each analysed IP costs
 * one credit and one daily lookup (FREE 20/day, PRO/PREMIUM unlimited). Guests
 * (or a deployment without PostgreSQL) get the FREE batch limit without a ledger.
 */
export const POST = withApi("/api/ip/batch", async (request: NextRequest) => {
  const forwarded = request.headers.get("x-forwarded-for") ?? "local";
  const limit = rateLimit(`ip-batch:${forwarded}`, 12, 60_000);
  if (!limit.allowed) {
    throw new ApiError(429, "배치 분석 요청이 너무 많습니다. 잠시 후 다시 시도하세요.", "RATE_LIMITED");
  }

  const access = await resolveAccess();
  if (access.suspended) {
    throw new ApiError(403, "정지된 계정입니다. 관리자에게 문의하세요.", "ACCOUNT_SUSPENDED");
  }

  const body = await parseJson(request, batchAnalyzeSchema);

  // Normalise + de-duplicate while keeping the operator's order.
  const seen = new Set<string>();
  const ips: string[] = [];
  const invalid: TargetResult[] = [];
  for (const raw of body.ips) {
    const normalized = normalizePseudoIp(raw);
    if (!normalized || isIP(normalized) === 0) {
      invalid.push({ ip: raw, record: null, error: "INVALID_IP" });
      continue;
    }
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    ips.push(normalized);
  }

  const batchLimit = access.batchLimit;
  if (ips.length > batchLimit) {
    throw new ApiError(
      422,
      `현재 플랜(${access.plan})의 배치 한도는 ${batchLimit}개입니다. 플랜을 업그레이드하면 더 많은 IP를 한 번에 분석할 수 있습니다.`,
      "BATCH_LIMIT",
      { batchLimit, requested: ips.length, plan: access.plan },
    );
  }

  // Reserve the quota up front so concurrent requests cannot overdraw the balance.
  let charged = 0;
  let snapshot: BillingSnapshot | null = null;
  if (access.userId && access.dbAvailable) {
    try {
      const consumed = await consumeLookups(access.userId, ips.length);
      charged = consumed.charged;
      snapshot = consumed;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      // DB hiccup: continue read-only rather than failing the whole batch.
    }
  }

  const deadline = Date.now() + BATCH_BUDGET_MS;
  const results = await mapWithConcurrency(ips, CONCURRENCY, async (ip) =>
    withDeadline<TargetResult>(
      lookupIp(ip).then((record) => ({
        ip,
        record: record.success ? record : null,
        error: record.success ? null : record.error ?? "LOOKUP_FAILED",
      })),
      deadline,
      { ip, record: null, error: "BATCH_DEADLINE" },
    ),
  );

  const targets = [...invalid, ...results];
  const analyzed = results.filter((item) => item.record).length;
  const failed = targets.length - analyzed;

  // --- v3: reverse-geocode every distinct coordinate into 시/도·구·동 ---------
  const geoByKey = new Map<string, GeoHierarchy | null>();
  const keys = new Map<string, { latitude: number; longitude: number }>();
  for (const item of results) {
    if (!item.record || item.record.latitude == null || item.record.longitude == null) continue;
    const key = `${item.record.latitude.toFixed(3)},${item.record.longitude.toFixed(3)}`;
    keys.set(key, { latitude: item.record.latitude, longitude: item.record.longitude });
  }
  await mapWithConcurrency(Array.from(keys.entries()), 4, async ([key, point]) => {
    const enriched = await withDeadline<GeoHierarchy | null>(
      reverseGeocode(point.latitude, point.longitude, { precision: "IP-APPROX", prefer: "bigdatacloud" }).then(
        (out) => out.result,
      ),
      Math.min(deadline + 4000, Date.now() + 6000),
      null,
    );
    geoByKey.set(key, enriched);
  });
  for (const item of results) {
    if (!item.record || item.record.latitude == null || item.record.longitude == null) continue;
    const key = `${item.record.latitude.toFixed(3)},${item.record.longitude.toFixed(3)}`;
    item.record.geo = geoByKey.get(key) ?? null;
  }

  // --- v3: persist the batch in the personal lookup history ------------------
  for (const item of results) {
    if (!item.record) continue;
    await logLookup({ userId: access.userId, record: item.record, source: "BATCH", geo: item.record.geo ?? null });
  }

  // An IP that could not be analysed should not keep its credit (the daily counter
  // still reflects the attempt, which is what the quota protects).
  const refundable = Math.max(0, ips.length - analyzed);
  let creditsRemaining = snapshot?.credits ?? access.credits;
  if (refundable > 0 && access.userId && access.dbAvailable && snapshot) {
    try {
      const refund = await grantCredits({
        userId: access.userId,
        amount: refundable,
        reason: "REFUND",
        note: `배치 분석 실패 ${refundable}건 크레딧 환급`,
      });
      creditsRemaining = refund.balanceAfter;
    } catch {
      // non-fatal
    }
  }

  const located = targets
    .filter((item): item is TargetResult & { record: IpLookup } => Boolean(item.record))
    .filter((item) => typeof item.record.latitude === "number" && typeof item.record.longitude === "number");

  const distances: { from: string; to: string; meters: number | null }[] = [];
  for (let i = 0; i < located.length; i += 1) {
    for (let j = i + 1; j < located.length; j += 1) {
      const a = located[i];
      const b = located[j];
      distances.push({
        from: a.ip,
        to: b.ip,
        meters: haversineMeters(
          { latitude: a.record.latitude as number, longitude: a.record.longitude as number },
          { latitude: b.record.latitude as number, longitude: b.record.longitude as number },
        ),
      });
    }
  }

  return ok({
    targets,
    distances,
    requested: body.ips.length,
    analyzed,
    failed,
    batchLimit,
    plan: access.plan,
    creditsCharged: Math.max(0, charged - refundable),
    creditsRemaining,
    usedToday: snapshot?.usedToday ?? access.usedToday,
    dailyLimit: snapshot?.dailyLimit ?? access.dailyLimit,
    notice:
      "IP 위치는 공개 데이터베이스의 도시 단위 추정치입니다. 위험도는 공개 신호 기반 휴리스틱이며 VPN 실제 IP 강제 추출은 수행하지 않습니다.",
    generatedAt: new Date().toISOString(),
  });
});
