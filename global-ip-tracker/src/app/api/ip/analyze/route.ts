import type { NextRequest } from "next/server";
import { isIP } from "node:net";
import { ApiError, ok, parseJson } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { analyzeSchema } from "@/lib/validation";
import { lookupIp, normalizePseudoIp } from "@/lib/ip";
import { rateLimit } from "@/lib/rate-limit";
import { getSessionUser } from "@/lib/session";
import { reverseGeocodeIp } from "@/lib/reverse-geocode";
import { logLookup } from "@/lib/lookups";
import { resolveAccess } from "@/lib/access";
import { consumeQuota } from "@/lib/quota";

export const dynamic = "force-dynamic";

/**
 * POST /api/ip/analyze
 * Geographic, network and VPN/proxy analysis of any IP address.
 *
 * v3 adds the reverse-geocoded hierarchy (시/도 · 구 · 동 · 도로명) of the IP's
 * estimated position and records the lookup in the caller's history.
 *
 * v3.1.0 spends one daily IP lookup (FREE 10 · 프리미엄 30) and returns the
 * running quota so the HUD can show `오늘 IP 추적: N / 10회`.
 */
export const POST = withApi("/api/ip/analyze", async (request: NextRequest) => {
  const forwarded = request.headers.get("x-forwarded-for") ?? "local";
  const limit = rateLimit(`ip-analyze:${forwarded}`, 20, 60_000);
  if (!limit.allowed) throw new ApiError(429, "분석 요청이 너무 많습니다. 잠시 후 다시 시도하세요.", "RATE_LIMITED");

  const access = await resolveAccess();
  if (access.suspended) {
    throw new ApiError(403, "정지된 계정입니다. 관리자에게 문의하세요.", "ACCOUNT_SUSPENDED");
  }

  const { ip: raw } = await parseJson(request, analyzeSchema);
  const ip = normalizePseudoIp(raw);
  if (!ip || isIP(ip) === 0) {
    throw new ApiError(422, "올바른 IPv4 또는 IPv6 주소를 입력하세요.", "INVALID_IP");
  }

  // Quota first: a blocked request must not hit the upstream providers.
  const quota = await consumeQuota(access, 1);

  const result = await lookupIp(ip);
  if (!result.success) {
    throw new ApiError(502, "IP 정보를 조회하지 못했습니다. 잠시 후 다시 시도하세요.", "LOOKUP_FAILED");
  }

  const geo = await reverseGeocodeIp(result.latitude, result.longitude, "nominatim");

  let userId: string | null = access.userId;
  if (!userId) {
    try {
      userId = (await getSessionUser())?.id ?? null;
    } catch {
      userId = null;
    }
  }
  await logLookup({ userId, record: result, source: "ANALYZE", geo });

  return ok({
    ...result,
    geo,
    resolvedHostname: null,
    quota,
    privacyNotice:
      "위치는 공개 IP 데이터베이스의 추정치이며 실제 접속 위치와 다를 수 있습니다. 동/도로명은 그 추정 좌표를 역지오코딩한 결과로 약 5–15km 오차가 있습니다. VPN/프록시 여부는 공개 DB 신호와 ISP 이름 기반 휴리스틱으로 판단합니다.",
    fetchedAt: new Date().toISOString(),
  });
});
