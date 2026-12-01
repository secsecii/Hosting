"use client";

import { useCallback, useMemo, useState } from "react";
import { Badge, ErrorNote, Panel } from "@/components/ui";
import { apiFetch, downloadJson, downloadText, fileStamp, formatNumber } from "@/lib/client";
import { buildReportCsv } from "@/lib/csv";
import { formatDistance, haversineMeters, riskColor, type GeoPoint } from "@/lib/geo";
import { canExport, planOf } from "@/lib/plans";
import type { BatchAnalysisResponse, BatchTarget, PlanId } from "@/types";

function parseIps(text: string): string[] {
  return Array.from(
    new Set(
      text
        .split(/[\s,;]+/)
        .map((value) => value.trim())
        .filter((value) => value.length >= 3),
    ),
  );
}

function flagOf(countryCode: string | null): string {
  if (!countryCode || countryCode.length !== 2) return "🏳️";
  return String.fromCodePoint(...countryCode.toUpperCase().split("").map((char) => 127397 + char.charCodeAt(0)));
}

/**
 * Batch multi-IP analysis.
 *
 * One request → geo/ISP/ASN/risk for every IP, the pairwise distance matrix and
 * a set of map pins. The server enforces the plan's batch limit and charges one
 * credit per analysed IP; this panel mirrors those rules so the operator sees the
 * limit before the request is made.
 */
export default function BatchPanel({
  myPoint,
  plan,
  batchLimit,
  onPins,
}: {
  myPoint: GeoPoint | null;
  plan: PlanId | null;
  batchLimit: number;
  onPins: (targets: BatchTarget[], points: GeoPoint[]) => void;
}) {
  const [input, setInput] = useState("8.8.8.8\n1.1.1.1\n210.220.163.82");
  const [result, setResult] = useState<BatchAnalysisResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsed = useMemo(() => parseIps(input), [input]);
  const overLimit = parsed.length > batchLimit;

  const run = useCallback(async () => {
    if (parsed.length === 0) {
      setError("분석할 IP를 입력하세요.");
      return;
    }
    if (overLimit) {
      setError(`현재 한도는 ${batchLimit}개입니다. 목록을 줄이거나 플랜을 업그레이드하세요.`);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<BatchAnalysisResponse>(
        "/api/ip/batch",
        { method: "POST", body: JSON.stringify({ ips: parsed }) },
        { timeoutMs: 30000 },
      );
      setResult(data);
      const points = data.targets
        .filter((target): target is BatchTarget & { record: NonNullable<BatchTarget["record"]> } => Boolean(target.record))
        .filter((target) => typeof target.record.latitude === "number" && typeof target.record.longitude === "number")
        .map((target) => ({ latitude: target.record.latitude as number, longitude: target.record.longitude as number }));
      onPins(data.targets, points);
    } catch (err) {
      setError(err instanceof Error ? err.message : "배치 분석에 실패했습니다.");
    } finally {
      setLoading(false);
    }
  }, [batchLimit, onPins, overLimit, parsed]);

  const exportJson = useCallback(() => {
    if (!result) return;
    downloadJson(`gip-batch-${fileStamp()}.json`, {
      app: "GLOBAL IP TRACKER",
      version: "3.1.0",
      generatedAt: new Date().toISOString(),
      plan: plan ?? "FREE",
      batch: result,
    });
  }, [plan, result]);

  const exportCsv = useCallback(() => {
    if (!result) return;
    const csv = buildReportCsv({
      generatedAt: new Date().toISOString(),
      plan: plan ?? "FREE",
      user: null,
      ip: null,
      gps: null,
      targets: result.targets
        .filter((target) => target.record)
        .map((target) => ({
          ip: target.record?.ip ?? target.ip,
          city: target.record?.city ?? null,
          country: target.record?.country ?? null,
          state: target.record?.geo?.state ?? null,
          district: target.record?.geo?.district ?? null,
          neighborhood: target.record?.geo?.neighborhood ?? null,
          road: target.record?.geo?.road ?? null,
          isp: target.record?.isp ?? null,
          asn: target.record?.asn ?? null,
          risk: target.record?.riskScore ?? null,
          latitude: target.record?.latitude ?? null,
          longitude: target.record?.longitude ?? null,
          distanceFromMeM:
            myPoint && target.record && typeof target.record.latitude === "number" && typeof target.record.longitude === "number"
              ? Math.round(
                  haversineMeters(myPoint, {
                    latitude: target.record.latitude,
                    longitude: target.record.longitude,
                  }),
                )
              : null,
        })),
      geofenceEvents: [],
    });
    downloadText(`gip-batch-${fileStamp()}.csv`, csv);
  }, [myPoint, plan, result]);

  const located = result?.targets.filter((target) => target.record) ?? [];
  const topDistances = (result?.distances ?? [])
    .filter((distance) => distance.meters != null)
    .sort((a, b) => (b.meters ?? 0) - (a.meters ?? 0))
    .slice(0, 6);

  return (
    <Panel
      title="BATCH ANALYSIS"
      code="BATCH"
      action={<Badge tone={plan === "PREMIUM_PLUS" ? "violet" : plan === "PRO" ? "cyan" : "slate"}>{plan ?? "GUEST"} · MAX {batchLimit}</Badge>}
    >
      <p className="text-[11px] leading-relaxed text-slate-500">
        여러 IP를 한 번에 분석해 위치·ISP·ASN·위험도와 <strong className="text-slate-300">상호 거리 행렬</strong>을 계산합니다.
        플랜별 한도: FREE 3 · PRO 15 · PREMIUM+ 50 (IP 1건당 1 크레딧).
      </p>

      <textarea
        value={input}
        onChange={(event) => setInput(event.target.value)}
        rows={5}
        spellCheck={false}
        placeholder={"8.8.8.8\n1.1.1.1\n2606:4700::1111"}
        className="input mt-3 w-full resize-y font-mono text-[12px] leading-relaxed"
      />

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <p className={`font-mono text-[10px] uppercase tracking-[0.14em] ${overLimit ? "text-neonSoft" : "text-slate-500"}`}>
          {parsed.length} / {batchLimit} IP {overLimit ? "· 한도 초과" : "· 준비됨"}
        </p>
        <div className="flex gap-1.5">
          <button type="button" onClick={() => setInput("")} className="btn btn-sm">
            초기화
          </button>
          <button type="button" disabled={loading || overLimit} onClick={() => void run()} className="btn-primary btn-sm px-3">
            {loading ? "SCANNING..." : "일괄 분석"}
          </button>
        </div>
      </div>

      {error && (
        <div className="mt-3">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}

      {result && (
        <div className="mt-4 space-y-3">
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            {[
              ["ANALYZED", String(result.analyzed)],
              ["FAILED", String(result.failed)],
              ["CHARGED", `${formatNumber(result.creditsCharged)} cr`],
              ["PLAN", planOf(result.plan).name],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg border border-line/50 bg-void/30 px-2 py-1.5">
                <p className="font-mono text-[8px] uppercase tracking-[0.16em] text-slate-500">{label}</p>
                <p className="font-mono text-[11px] text-slate-200">{value}</p>
              </div>
            ))}
          </div>

          <div className="overflow-x-auto rounded-lg border border-line/60">
            <table className="w-full min-w-[560px] text-left text-[11px]">
              <thead>
                <tr className="border-b border-line/60 font-mono text-[8px] uppercase tracking-[0.14em] text-slate-500">
                  <th className="px-2 py-1.5">IP</th>
                  <th className="px-2 py-1.5">LOCATION · 동</th>
                  <th className="px-2 py-1.5">ISP / ASN</th>
                  <th className="px-2 py-1.5">RISK</th>
                  <th className="px-2 py-1.5 text-right">FROM ME</th>
                </tr>
              </thead>
              <tbody>
                {result.targets.map((target) => {
                  const record = target.record;
                  const distance =
                    myPoint && record && typeof record.latitude === "number" && typeof record.longitude === "number"
                      ? haversineMeters(myPoint, { latitude: record.latitude, longitude: record.longitude })
                      : null;
                  return (
                    <tr key={target.ip} className="border-b border-line/30 last:border-0">
                      <td className="px-2 py-1.5 font-mono text-slate-200">{target.ip}</td>
                      <td className="px-2 py-1.5 text-slate-300">
                        {record ? (
                          <>
                            <span className="block">{`${flagOf(record.countryCode)} ${[record.geo?.district, record.city, record.country].filter(Boolean).join(", ") || "—"}`}</span>
                            {record.geo?.neighborhood && (
                              <span className="block font-mono text-[9px] text-cyan/80">동/읍/면 · {record.geo.neighborhood}</span>
                            )}
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="max-w-[180px] truncate px-2 py-1.5 text-slate-400">
                        {record ? `${record.isp ?? record.org ?? "—"}${record.asn ? ` · ${record.asn}` : ""}` : "—"}
                      </td>
                      <td className="px-2 py-1.5">
                        {record ? (
                          <span style={{ color: riskColor(record.riskScore) }} className="font-mono">
                            {record.riskScore}
                          </span>
                        ) : (
                          <span className="font-mono text-[10px] text-neonSoft">{target.error ?? "FAILED"}</span>
                        )}
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono text-slate-400">{distance != null ? formatDistance(distance) : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {topDistances.length > 0 && (
            <div className="rounded-lg border border-line/60 bg-void/30 p-2.5">
              <p className="kicker">DISTANCE MATRIX · FARTHEST PAIRS</p>
              <ul className="mt-1.5 space-y-1">
                {topDistances.map((pair) => (
                  <li key={`${pair.from}-${pair.to}`} className="flex items-center justify-between gap-2 font-mono text-[10px] text-slate-400">
                    <span className="truncate">
                      {pair.from} ↔ {pair.to}
                    </span>
                    <span className="text-cyan">{formatDistance(pair.meters)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex flex-wrap gap-1.5">
            <button type="button" onClick={() => onPins(result.targets, located.length > 0 ? located.map((target) => ({ latitude: target.record!.latitude as number, longitude: target.record!.longitude as number })) : [])} className="chip hover:border-amber/60">
              지도에 핀 표시
            </button>
            <button type="button" onClick={exportJson} className="chip hover:border-mint/60">
              JSON 내보내기
            </button>
            <button
              type="button"
              onClick={exportCsv}
              disabled={!canExport(plan, "csv")}
              className={`chip ${canExport(plan, "csv") ? "hover:border-mint/60" : "opacity-50"}`}
              title={canExport(plan, "csv") ? "CSV 리포트" : "CSV 리포트는 PRO / PREMIUM+ 플랜에서 사용할 수 있습니다"}
            >
              CSV 리포트 {canExport(plan, "csv") ? "" : "· PRO+"}
            </button>
          </div>
          <p className="font-mono text-[9px] leading-relaxed text-slate-600">{result.notice}</p>
        </div>
      )}
    </Panel>
  );
}
