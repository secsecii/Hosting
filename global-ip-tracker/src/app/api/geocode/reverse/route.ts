import type { NextRequest } from "next/server";
import { ApiError, ok } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { rateLimit } from "@/lib/rate-limit";
import { isPlausibleCoordinate, reverseGeocode } from "@/lib/reverse-geocode";
import type { GeoHierarchy } from "@/types";

export const dynamic = "force-dynamic";

/**
 * GET /api/geocode/reverse?lat=35.1681&lng=129.1050&precision=GPS&refresh=1
 *
 * Resolves a coordinate to the full Korean hierarchy:
 *   국가 · 시/도 · 시/군/구 · 동/읍/면/리 · 도로명 · 우편번호
 *
 * Nominatim is tried first (zoom 18 + addressdetails, Korean first), with
 * BigDataCloud as the fallback. Results are cached server-side for 10 minutes.
 */
export const GET = withApi("/api/geocode/reverse", async (request: NextRequest) => {
  const url = new URL(request.url);
  const latitude = Number(url.searchParams.get("lat"));
  const longitude = Number(url.searchParams.get("lng") ?? url.searchParams.get("lon"));
  if (!isPlausibleCoordinate(latitude, longitude)) {
    throw new ApiError(422, "위도·경도 값이 올바르지 않습니다.", "INVALID_COORDINATE");
  }

  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  const limit = rateLimit(`reverse-geocode:${forwarded}`, 60, 60_000);
  if (!limit.allowed) {
    throw new ApiError(429, "역지오코딩 요청이 너무 많습니다. 잠시 후 다시 시도하세요.", "RATE_LIMITED");
  }

  const rawPrecision = url.searchParams.get("precision");
  const precision: GeoHierarchy["precision"] =
    rawPrecision === "IP-APPROX" || rawPrecision === "MAP-CLICK" ? rawPrecision : "GPS";

  const result = await reverseGeocode(latitude, longitude, {
    precision,
    refresh: url.searchParams.get("refresh") === "1",
  });

  return ok({
    result: result.result,
    cached: result.cached,
    lookupMs: result.lookupMs,
    fallbackUsed: result.fallbackUsed,
    notice:
      precision === "IP-APPROX"
        ? "IP 데이터베이스가 알려준 ISP 노드 위치를 역지오코딩한 결과입니다 (약 5–15km 오차). 기기 위치가 아닙니다."
        : precision === "MAP-CLICK"
          ? "지도에서 직접 지정한 좌표의 행정구역입니다."
          : "브라우저 GPS 좌표를 역지오코딩한 결과입니다 (동/도로명 단위).",
    generatedAt: new Date().toISOString(),
  });
});
