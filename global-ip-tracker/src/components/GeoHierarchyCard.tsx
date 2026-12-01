"use client";

import type { GeoHierarchy } from "@/types";

/**
 * Full administrative hierarchy for one coordinate:
 *   국가 · 시/도 · 시/군/구 · 동/읍/면/리 · 도로명 · 우편번호
 *
 * The precision badge is deliberately blunt: an IP-derived name is only
 * ~5–15 km accurate (the ISP node), while a GPS fix is metre-level.
 */
export default function GeoHierarchyCard({
  geo,
  loading,
  error,
  precisionNote,
  compact = false,
  onRefresh,
}: {
  geo: GeoHierarchy | null;
  loading?: boolean;
  error?: string | null;
  precisionNote?: string | null;
  compact?: boolean;
  onRefresh?: () => void;
}) {
  if (loading) {
    return (
      <div className="rounded-xl border border-line/60 bg-void/40 px-3 py-2.5">
        <p className="kicker">REVERSE GEOCODING</p>
        <p className="mt-1 animate-pulse font-mono text-[11px] text-slate-500">동/도로명 확인 중...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-xl border border-amber/30 bg-amber/[0.05] px-3 py-2.5">
        <p className="kicker text-amber/80">REVERSE GEOCODING</p>
        <p className="mt-1 text-[11px] leading-relaxed text-amber">{error}</p>
        {onRefresh && (
          <button type="button" onClick={onRefresh} className="btn btn-sm mt-2">
            다시 시도
          </button>
        )}
      </div>
    );
  }

  if (!geo) return null;

  const tone =
    geo.precision === "GPS" ? "text-mint" : geo.precision === "MAP-CLICK" ? "text-cyan" : "text-amber";
  const label =
    geo.precision === "GPS" ? "GPS · 동/도로명 단위" : geo.precision === "MAP-CLICK" ? "지도 지정 좌표" : "IP 추정 · 약 5–15km";

  const rows: { label: string; value: string | null }[] = [
    { label: "국가", value: geo.country },
    { label: "시/도", value: geo.state },
    { label: "시/군/구", value: geo.district },
    { label: "동/읍/면", value: geo.neighborhood },
    { label: "도로명", value: geo.road },
    { label: "우편번호", value: geo.postcode },
  ];

  return (
    <div className={`rounded-xl border border-line/60 bg-void/40 ${compact ? "px-3 py-2" : "p-3"}`}>
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <p className="kicker">ADMINISTRATIVE AREA · 행정구역</p>
        <span className={`font-mono text-[9px] uppercase tracking-[0.14em] ${tone}`}>{label}</span>
      </div>
      <p className="mt-1.5 text-[12px] leading-snug text-slate-100">{geo.displayName}</p>
      {!compact && (
        <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-3">
          {rows.map((row) => (
            <div key={row.label} className="rounded-lg border border-line/40 px-2 py-1.5">
              <p className="font-mono text-[8px] uppercase tracking-[0.16em] text-slate-600">{row.label}</p>
              <p className="mt-0.5 break-all text-[11px] text-slate-300">{row.value ?? "—"}</p>
            </div>
          ))}
        </div>
      )}
      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1 font-mono text-[9px] text-slate-600">
        <span>
          {geo.latitude.toFixed(5)}, {geo.longitude.toFixed(5)} · {geo.provider}
        </span>
        {onRefresh && (
          <button type="button" onClick={onRefresh} className="text-slate-500 hover:text-slate-200">
            ↻ 새로고침
          </button>
        )}
      </div>
      {precisionNote && <p className="mt-1.5 text-[10px] leading-relaxed text-slate-500">{precisionNote}</p>}
    </div>
  );
}
