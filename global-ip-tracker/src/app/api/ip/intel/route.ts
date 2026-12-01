import type { NextRequest } from "next/server";
import { isIP } from "node:net";
import { ApiError, ok } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { lookupIp, normalizePseudoIp } from "@/lib/ip";
import { reverseDns, tcpLatency } from "@/lib/ip-intel";
import { rateLimit } from "@/lib/rate-limit";
import { resolveAccess } from "@/lib/access";
import { consumeQuota, readQuota } from "@/lib/quota";
import type { NetworkIntel } from "@/types";

export const dynamic = "force-dynamic";

/**
 * GET /api/ip/intel?ip=8.8.8.8
 *
 * Network & threat-intelligence panel data for one address:
 *   reverse DNS (PTR), one TCP handshake to 443 (RTT), ASN/ISP/org, timezone,
 *   currency and the proxy/VPN/Tor/hosting signals the providers report.
 *
 * No port scan and no attempt to reveal a visitor behind a VPN — one ordinary
 * connection, then stop.
 *
 * v3.1.0 quota: a plain panel load is a *detail view* of an IP that was already
 * looked up, so it is not charged. `?mode=lookup` (the explicit 재측정 action)
 * spends one daily IP lookup (FREE 10 · 프리미엄 30) and is refused at the limit.
 * Every response carries the running quota.
 */
export const GET = withApi("/api/ip/intel", async (request: NextRequest) => {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  const limit = rateLimit(`ip-intel:${forwarded}`, 20, 60_000);
  if (!limit.allowed) throw new ApiError(429, "요청이 너무 많습니다. 잠시 후 다시 시도하세요.", "RATE_LIMITED");

  const access = await resolveAccess();
  if (access.suspended) {
    throw new ApiError(403, "정지된 계정입니다. 관리자에게 문의하세요.", "ACCOUNT_SUSPENDED");
  }

  const url = new URL(request.url);
  const ip = normalizePseudoIp(url.searchParams.get("ip"));
  if (!ip || isIP(ip) === 0) throw new ApiError(422, "올바른 IPv4 또는 IPv6 주소를 입력하세요.", "INVALID_IP");

  const [record, ptr, latency] = await Promise.all([
    lookupIp(ip),
    reverseDns(ip),
    tcpLatency(ip),
  ]);

  const quota =
    url.searchParams.get("mode") === "lookup" ? await consumeQuota(access, 1) : await readQuota(access);

  const intel: NetworkIntel = {
    ip,
    reverseDns: ptr ?? record.domain ?? null,
    latencyMs: latency.latencyMs,
    latencyTarget: latency.target,
    asn: record.asn,
    isp: record.isp,
    org: record.org,
    timezone: record.timezone,
    currency: record.currency ?? null,
    currencyCode: record.currencyCode ?? null,
    proxySignal: record.proxy,
    vpnSignal: record.vpn,
    hostingSignal: record.hosting,
    torSignal: record.tor,
    ipv4: record.version === 4,
    ipv6: record.version === 6,
    measuredAt: new Date().toISOString(),
    notice:
      "역방향 DNS(PTR)와 443 포트 TCP 핸드셰이크 1회로 측정한 값입니다. 지연은 경로·혼잡에 따라 달라지며, VPN/프록시 판정은 공개 DB 신호 기반 휴리스틱입니다.",
  };

  return ok({ intel, record, quota });
});
