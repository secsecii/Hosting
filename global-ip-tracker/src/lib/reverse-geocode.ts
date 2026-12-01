/**
 * Reverse geocoding with the full Korean administrative hierarchy.
 *
 * v3.0.0 resolves every analysed IP, every GPS fix shown in the inspector and
 * every map click into:
 *   국가 · 시/도 · 시/군/구 · 동/읍/면/리 · 도로명/우편번호
 *
 * Two public, key-less services are chained (Nominatim first, BigDataCloud as a
 * fallback) behind a small in-process cache, each with its own AbortController
 * timeout. `precision` is always carried through so the UI can keep honest
 * labels: an IP-derived name is ~5–15 km accurate at best, a GPS fix is metre
 * accurate, a map click is wherever the user pointed.
 *
 * Network access is never required for the app to boot: on failure the helpers
 * return `null` and the caller shows coordinates only.
 */

import type { GeoHierarchy } from "@/types";

const NOMINATIM_URL = "https://nominatim.openstreetmap.org/reverse";
const BIGDATACLOUD_URL = "https://api.bigdatacloud.net/data/reverse-geocode-client";
const USER_AGENT = "GlobalIpTracker/3.0 (self-hosted; contact: admin@localhost)";

interface CacheEntry {
  value: GeoHierarchy | null;
  at: number;
}

const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX = 600;
const cache = new Map<string, CacheEntry>();

function cacheKey(latitude: number, longitude: number): string {
  return `${latitude.toFixed(4)},${longitude.toFixed(4)}`;
}

function readCache(latitude: number, longitude: number): CacheEntry | undefined {
  const key = cacheKey(latitude, longitude);
  const hit = cache.get(key);
  if (!hit) return undefined;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    cache.delete(key);
    return undefined;
  }
  return hit;
}

function writeCache(latitude: number, longitude: number, value: GeoHierarchy | null): void {
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  cache.set(cacheKey(latitude, longitude), { value, at: Date.now() });
}

async function fetchJson(url: string, timeoutMs = 5000): Promise<Record<string, unknown> | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      cache: "no-store",
      headers: {
        accept: "application/json",
        "accept-language": "ko,en",
        "user-agent": USER_AGENT,
      },
    });
    if (!response.ok) return null;
    return (await response.json()) as Record<string, unknown>;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function text(value: unknown): string | null {
  if (typeof value === "string" && value.trim().length > 0) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function joinName(parts: (string | null | undefined)[], separator = " "): string {
  return parts.filter((part): part is string => Boolean(part && part.trim())).join(separator);
}

export interface ReverseGeocodeOptions {
  precision?: GeoHierarchy["precision"];
  /** Force a fresh lookup (bypasses the cache). */
  refresh?: boolean;
  /**
   * Which service to try first. Nominatim is more detailed but asks for ≤1 req/s;
   * bulk paths (batch analysis) use BigDataCloud first to stay within policy.
   */
  prefer?: "nominatim" | "bigdatacloud";
}

interface HierarchyCore {
  country: string | null;
  countryCode: string | null;
  state: string | null;
  district: string | null;
  neighborhood: string | null;
  road: string | null;
  postcode: string | null;
  provider: string;
}

function finish(
  core: HierarchyCore,
  latitude: number,
  longitude: number,
  precision: GeoHierarchy["precision"],
): GeoHierarchy {
  const displayName =
    joinName([core.country, core.state, core.district, core.neighborhood], " ") ||
    joinName([core.country, core.state, core.district], " ") ||
    `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;
  return {
    country: core.country,
    countryCode: core.countryCode,
    state: core.state,
    district: core.district,
    neighborhood: core.neighborhood,
    road: core.road,
    postcode: core.postcode,
    displayName: core.road ? `${displayName} · ${core.road}` : displayName,
    latitude,
    longitude,
    provider: core.provider,
    precision,
    language: "ko",
  };
}

/** Maps a Nominatim `address` object onto the Korean hierarchy. */
export function hierarchyFromNominatim(
  address: Record<string, string> | undefined,
  latitude: number,
  longitude: number,
  precision: GeoHierarchy["precision"] = "GPS",
): GeoHierarchy {
  const a = address ?? {};
  const state = text(a.state) ?? text(a.province) ?? text(a.region) ?? text(a.state_district);
  const district =
    text(a.city_district) ??
    text(a.borough) ??
    text(a.county) ??
    text(a.city) ??
    text(a.municipality) ??
    text(a.town);
  const neighborhood =
    text(a.neighbourhood) ??
    text(a.suburb) ??
    text(a.quarter) ??
    text(a.village) ??
    text(a.hamlet) ??
    text(a.city_district);
  const roadParts = [text(a.road) ?? text(a.pedestrian) ?? text(a.footway), text(a.house_number)];
  return finish(
    {
      country: text(a.country),
      countryCode: text(a.country_code)?.toUpperCase() ?? null,
      state,
      district,
      neighborhood,
      road: joinName(roadParts),
      postcode: text(a.postcode),
      provider: "nominatim",
    },
    latitude,
    longitude,
    precision,
  );
}

/** Maps a BigDataCloud reverse-geocode-client response onto the hierarchy. */
export function hierarchyFromBigDataCloud(
  data: Record<string, unknown>,
  latitude: number,
  longitude: number,
  precision: GeoHierarchy["precision"] = "GPS",
): GeoHierarchy {
  const info = (data.localityInfo ?? {}) as Record<string, unknown>;
  const admin = Array.isArray(info.administrative) ? (info.administrative as Record<string, unknown>[]) : [];
  const byLevel = (levels: number[]) => {
    for (const level of levels) {
      const match = admin.find((item) => Number(item.adminLevel) === level && text(item.name));
      if (match) return text(match.name);
    }
    return null;
  };
  const subdivision = text(data.principalSubdivision);
  const city = text(data.city);
  const locality = text(data.locality);
  return finish(
    {
      country: text(data.countryName),
      countryCode: text(data.countryCode)?.toUpperCase() ?? null,
      state: subdivision,
      district: byLevel([5, 6, 7]) ?? city,
      neighborhood: locality ?? city ?? byLevel([8, 9, 10]),
      road: text(data.street) ?? null,
      postcode: text(data.postcode),
      provider: "bigdatacloud",
    },
    latitude,
    longitude,
    precision,
  );
}

async function fromNominatim(
  latitude: number,
  longitude: number,
  precision: GeoHierarchy["precision"],
): Promise<GeoHierarchy | null> {
  const url = new URL(NOMINATIM_URL);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("lat", String(latitude));
  url.searchParams.set("lon", String(longitude));
  url.searchParams.set("zoom", "18");
  url.searchParams.set("addressdetails", "1");
  url.searchParams.set("accept-language", "ko,en");
  const data = await fetchJson(url.toString(), 5500);
  if (!data) return null;
  const address = (data.address ?? undefined) as Record<string, string> | undefined;
  if (!address) return null;
  return hierarchyFromNominatim(address, latitude, longitude, precision);
}

async function fromBigDataCloud(
  latitude: number,
  longitude: number,
  precision: GeoHierarchy["precision"],
): Promise<GeoHierarchy | null> {
  const url = new URL(BIGDATACLOUD_URL);
  url.searchParams.set("latitude", String(latitude));
  url.searchParams.set("longitude", String(longitude));
  url.searchParams.set("localityLanguage", "ko");
  const data = await fetchJson(url.toString(), 4500);
  if (!data) return null;
  if (!text(data.countryName) && !text(data.city) && !text(data.locality)) return null;
  return hierarchyFromBigDataCloud(data, latitude, longitude, precision);
}

export interface ReverseGeocodeResult {
  result: GeoHierarchy | null;
  cached: boolean;
  lookupMs: number;
  fallbackUsed: boolean;
}

/** Reverse-geocodes one coordinate, Nominatim first with a BigDataCloud fallback. */
export async function reverseGeocode(
  latitude: number,
  longitude: number,
  options: ReverseGeocodeOptions = {},
): Promise<ReverseGeocodeResult> {
  const started = Date.now();
  const precision = options.precision ?? "GPS";
  const hit = options.refresh ? undefined : readCache(latitude, longitude);
  if (hit) {
    return { result: hit.value, cached: true, lookupMs: Date.now() - started, fallbackUsed: false };
  }

  let result: GeoHierarchy | null = null;
  let fallbackUsed = false;
  if (options.prefer === "bigdatacloud") {
    result = await fromBigDataCloud(latitude, longitude, precision);
    if (!result) {
      fallbackUsed = true;
      result = await fromNominatim(latitude, longitude, precision);
    }
  } else {
    result = await fromNominatim(latitude, longitude, precision);
    if (!result) {
      fallbackUsed = true;
      result = await fromBigDataCloud(latitude, longitude, precision);
    }
  }

  writeCache(latitude, longitude, result);
  return { result, cached: false, lookupMs: Date.now() - started, fallbackUsed };
}

/**
 * Enriches an IP lookup with the hierarchy of its estimated position.
 * IP coordinates come from the ISP node, so the label is explicitly
 * `IP-APPROX` (roughly 5–15 km) and never presented as a device position.
 */
export async function reverseGeocodeIp(
  latitude: number | null,
  longitude: number | null,
  prefer: "nominatim" | "bigdatacloud" = "nominatim",
): Promise<GeoHierarchy | null> {
  if (latitude == null || longitude == null) return null;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  const { result } = await reverseGeocode(latitude, longitude, { precision: "IP-APPROX", prefer });
  return result;
}

/** True when a coordinate falls in a plausible range. */
export function isPlausibleCoordinate(latitude: number, longitude: number): boolean {
  return (
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    Math.abs(latitude) <= 90 &&
    Math.abs(longitude) <= 180 &&
    !(latitude === 0 && longitude === 0)
  );
}
