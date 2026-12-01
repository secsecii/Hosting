/**
 * Persistence for IP lookups (v3.0.0).
 *
 * The admin inspector and the dashboard timeline read this table. Logging is
 * best-effort: a database hiccup must never fail an otherwise good lookup.
 */

import { prisma } from "@/lib/prisma";
import type { IpLookup } from "@/lib/ip";
import type { GeoHierarchy } from "@/types";

export type LookupSource = "ANALYZE" | "IP_ME" | "BATCH" | "GPS" | "MAP_CLICK";

export interface LogLookupInput {
  userId: string | null;
  record: IpLookup;
  source: LookupSource;
  geo?: GeoHierarchy | null;
}

export async function logLookup({ userId, record, source, geo }: LogLookupInput): Promise<void> {
  try {
    await prisma.lookupLog.create({
      data: {
        userId,
        ip: record.ip.slice(0, 64),
        version: record.version,
        country: record.country,
        countryCode: record.countryCode,
        region: record.region,
        city: record.city,
        district: geo?.district ?? null,
        neighborhood: geo?.neighborhood ?? null,
        road: geo?.road ?? null,
        postal: geo?.postcode ?? record.postal,
        latitude: record.latitude,
        longitude: record.longitude,
        timezone: record.timezone,
        isp: record.isp,
        org: record.org,
        asn: record.asn,
        riskScore: record.riskScore,
        vpn: record.vpn,
        proxy: record.proxy,
        hosting: record.hosting,
        source,
      },
    });
  } catch {
    /* logging is optional */
  }
}

export async function recentLookups(userId: string, take = 40) {
  return prisma.lookupLog.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take,
  });
}

/** Neighbourhood transitions for a route: consecutive points whose 동 differs. */
export function neighborhoodTransitions<T extends { neighborhood?: string | null }>(
  points: T[],
): { index: number; neighborhood: string; previous: string | null }[] {
  const out: { index: number; neighborhood: string; previous: string | null }[] = [];
  let previous: string | null = null;
  points.forEach((point, index) => {
    const current = point.neighborhood ?? null;
    if (current && current !== previous) {
      out.push({ index, neighborhood: current, previous });
      previous = current;
    }
  });
  return out;
}
