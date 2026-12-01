"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, EmptyState, ErrorNote, Panel, Spinner } from "@/components/ui";
import { apiFetch } from "@/lib/client";
import type { NetworkIntel } from "@/types";

/**
 * Network & threat-intelligence panel for one IP:
 * reverse DNS, TCP latency, ASN/ISP/org, timezone, currency and the
 * proxy/VPN/Tor/hosting signals reported by public databases.
 *
 * The latency is one measured TCP handshake to port 443 — not an ICMP ping
 * (browsers cannot send ICMP), which the panel says explicitly.
 *
 * v3.1.0: an automatic load is a detail view (not charged); the 재측정 button sends
 * `mode=lookup` and spends one daily IP lookup (FREE 10 · 프리미엄 30).
 */
export default function NetworkIntelPanel({ ip }: { ip: string | null }) {
  const [intel, setIntel] = useState<NetworkIntel | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (address: string, force = false) => {
      setLoading(true);
      setError(null);
      try {
        const data = await apiFetch<{ intel: NetworkIntel }>(
          `/api/ip/intel?ip=${encodeURIComponent(address)}${force ? `&t=${Date.now()}&mode=lookup` : ""}`,
          undefined,
          { timeoutMs: 12000 },
        );
        setIntel(data.intel);
      } catch (err) {
        setError(err instanceof Error ? err.message : "네트워크 정보를 가져오지 못했습니다.");
        setIntel(null);
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    setIntel(null);
    setError(null);
    if (ip) void load(ip);
  }, [ip, load]);

  const signals = intel
    ? [
        { key: "VPN", on: intel.vpnSignal },
        { key: "PROXY", on: intel.proxySignal },
        { key: "TOR", on: intel.torSignal },
        { key: "HOSTING", on: intel.hostingSignal },
      ]
    : [];

  return (
    <Panel
      title="NETWORK & THREAT INTELLIGENCE"
      code="NET"
      action={
        ip ? (
          <button type="button" onClick={() => void load(ip, true)} disabled={loading} className="btn-ghost btn-sm">
            {loading ? "···" : "재측정"}
          </button>
        ) : undefined
      }
    >
      {!ip && <EmptyState title="분석할 IP가 없습니다" hint="IP를 분석하거나 내 접속 IP가 확인되면 자동으로 채워집니다." />}
      {ip && loading && !intel && (
        <div className="py-6 text-center">
          <Spinner label="PTR · TCP RTT 측정 중..." />
        </div>
      )}
      {error && <ErrorNote>{error}</ErrorNote>}
      {intel && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line/50 bg-void/40 px-3 py-2">
            <div>
              <p className="kicker">REMOTE HOST</p>
              <p className="font-mono text-[12px] text-slate-100">{intel.ip}</p>
              <p className="mt-0.5 break-all font-mono text-[10px] text-cyan/80">{intel.reverseDns ?? "PTR 없음"}</p>
            </div>
            <div className="text-right">
              <p className="kicker">TCP RTT</p>
              <p className="font-mono text-lg text-mint">
                {intel.latencyMs != null ? `${intel.latencyMs} ms` : "—"}
              </p>
              <p className="font-mono text-[9px] text-slate-600">{intel.latencyTarget}</p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            {[
              ["ASN", intel.asn ?? "—"],
              ["ISP", intel.isp ?? "—"],
              ["ORG", intel.org ?? "—"],
              ["TIMEZONE", intel.timezone ?? "—"],
              ["CURRENCY", intel.currency ? `${intel.currency} ${intel.currencyCode ?? ""}` : "—"],
              ["STACK", intel.ipv6 ? "IPv6" : intel.ipv4 ? "IPv4" : "—"],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg border border-line/40 px-2 py-1.5">
                <p className="kicker">{label}</p>
                <p className="mt-0.5 break-all font-mono text-[10px] text-slate-200">{value}</p>
              </div>
            ))}
          </div>

          <div>
            <p className="kicker">ANONYMIZER SIGNALS</p>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {signals.map((signal) => (
                <Badge key={signal.key} tone={signal.on ? "red" : "mint"}>
                  {signal.key} {signal.on ? "DETECTED" : "CLEAR"}
                </Badge>
              ))}
            </div>
          </div>

          <div className="rounded-lg border border-line/40 bg-void/40 px-2.5 py-2">
            <div className="flex items-center justify-between font-mono text-[9px] uppercase tracking-[0.14em] text-slate-600">
              <span>PROBE</span>
              <span>{intel.ipv4 ? "IPv4" : "IPv6"} · 1 TCP SYN</span>
            </div>
            <p className="mt-1 text-[10px] leading-relaxed text-slate-500">{intel.notice}</p>
          </div>
        </div>
      )}
    </Panel>
  );
}
