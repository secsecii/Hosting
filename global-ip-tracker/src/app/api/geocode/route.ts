import type { NextRequest } from "next/server";
import { ok, ApiError } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

interface NominatimResult {
  place_id: number;
  display_name: string;
  lat: string;
  lon: string;
  type: string;
  address?: Record<string, string>;
}

/**
 * GET /api/geocode?q=부산
 * Server-side proxy for OpenStreetMap Nominatim (country/city search).
 * A server proxy keeps the required User-Agent and avoids browser CORS issues.
 */
export const GET = withApi("/api/geocode", async (request: NextRequest) => {
  const query = (new URL(request.url).searchParams.get("q") ?? "").trim();
  if (query.length < 2) throw new ApiError(422, "두 글자 이상 입력하세요.", "QUERY_TOO_SHORT");

  const limit = rateLimit(`geocode:${request.headers.get("x-forwarded-for") ?? "local"}`, 30, 60_000);
  if (!limit.allowed) throw new ApiError(429, "검색 요청이 너무 많습니다.", "RATE_LIMITED");

  const url = new URL("https://nominatim.openstreetmap.org/search");
  url.searchParams.set("q", query);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("limit", "6");
  url.searchParams.set("addressdetails", "1");
  url.searchParams.set("accept-language", "ko,en");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const response = await fetch(url.toString(), {
      signal: controller.signal,
      headers: {
        "user-agent": "GlobalIpTracker/1.0 (self-hosted; contact: admin@localhost)",
        accept: "application/json",
      },
      cache: "no-store",
    });
    if (!response.ok) throw new ApiError(502, "지도 검색 서비스가 응답하지 않습니다.", "GEOCODE_FAILED");
    const raw = (await response.json()) as NominatimResult[];
    return ok({
      results: raw.map((item) => ({
        id: item.place_id,
        label: item.display_name,
        latitude: Number(item.lat),
        longitude: Number(item.lon),
        type: item.type,
        country: item.address?.country ?? null,
        city: item.address?.city ?? item.address?.town ?? item.address?.village ?? null,
      })),
    });
  } finally {
    clearTimeout(timer);
  }
});
