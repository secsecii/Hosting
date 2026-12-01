import type { NextRequest } from "next/server";
import { ok } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { lookupVisitor } from "@/lib/ip";
import { rateLimit } from "@/lib/rate-limit";
import { ApiError } from "@/lib/api";

export const dynamic = "force-dynamic";

/**
 * GET /api/ip/me
 * Public IP of the visitor (IPv4/IPv6 dual stack with graceful fallback) plus
 * country / region / city / ISP / ASN / timezone and public-DB VPN detection.
 */
export const GET = withApi("/api/ip/me", async (request: NextRequest) => {
  const forwarded = request.headers.get("x-forwarded-for") ?? "local";
  const limit = rateLimit(`ip-me:${forwarded}`, 60, 60_000);
  if (!limit.allowed) throw new ApiError(429, "조회 요청이 너무 많습니다.", "RATE_LIMITED");

  const visitor = await lookupVisitor(request.headers);

  return ok({
    ipv4: visitor.ipv4,
    ipv6: visitor.ipv6,
    primary: visitor.primary,
    source: visitor.source,
    note: visitor.note,
    dualStack: Boolean(visitor.ipv4?.success && visitor.ipv6?.success),
    fetchedAt: new Date().toISOString(),
  });
});
