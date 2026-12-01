"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, EmptyState, ErrorNote, Panel } from "@/components/ui";
import { apiFetch, formatDateTime } from "@/lib/client";
import { formatDistance, haversineMeters, type GeoPoint } from "@/lib/geo";
import type { PlanId, WaypointRow } from "@/types";

const LOCAL_WAYPOINTS = "gip:waypoints:v1";

function loadLocal(): WaypointRow[] {
  try {
    const raw = window.localStorage.getItem(LOCAL_WAYPOINTS);
    return raw ? (JSON.parse(raw) as WaypointRow[]) : [];
  } catch {
    return [];
  }
}

function saveLocal(rows: WaypointRow[]): void {
  try {
    window.localStorage.setItem(LOCAL_WAYPOINTS, JSON.stringify(rows));
  } catch {
    /* ignore */
  }
}

/**
 * Waypoint bookmarks — save the current GPS fix, the analysed IP target, or any
 * coordinate under a name, then fly the map to it later. Stored in PostgreSQL when
 * signed in (plan-limited), localStorage otherwise.
 */
export default function WaypointsPanel({
  point,
  accuracy,
  simulated,
  targetPoint,
  targetLabel,
  plan,
  waypointLimit,
  onFly,
}: {
  point: GeoPoint | null;
  accuracy: number | null;
  simulated: boolean;
  targetPoint: GeoPoint | null;
  targetLabel: string | null;
  plan: PlanId | null;
  waypointLimit: number;
  onFly: (point: GeoPoint) => void;
}) {
  const [rows, setRows] = useState<WaypointRow[]>([]);
  const [name, setName] = useState("");
  const [anchor, setAnchor] = useState<"self" | "target">("self");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [localOnly, setLocalOnly] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await apiFetch<{ waypoints: WaypointRow[] }>("/api/waypoints", undefined, { timeoutMs: 8000 });
        if (cancelled) return;
        setRows(data.waypoints);
        setLocalOnly(false);
      } catch {
        if (cancelled) return;
        setRows(loadLocal());
        setLocalOnly(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const commit = useCallback((next: WaypointRow[]) => {
    setRows(next);
    saveLocal(next);
  }, []);

  const add = useCallback(async () => {
    const origin = anchor === "target" ? targetPoint : point;
    if (!origin) {
      setError(anchor === "target" ? "타겟 IP를 먼저 분석하세요." : "GPS 위치를 먼저 확보하세요.");
      return;
    }
    if (waypointLimit !== 0 && rows.length >= waypointLimit) {
      setError(`현재 플랜은 웨이포인트 ${waypointLimit}개까지 저장할 수 있습니다.`);
      return;
    }
    const fallbackName =
      anchor === "target" ? `TARGET ${targetLabel ?? ""}`.trim() : `GPS ${new Date().toLocaleTimeString("ko-KR", { hour12: false })}`;
    const label = (name.trim() || fallbackName).slice(0, 40);
    setBusy("add");
    setError(null);
    const body = {
      name: label,
      latitude: origin.latitude,
      longitude: origin.longitude,
      accuracy: anchor === "self" ? accuracy ?? undefined : undefined,
      source: anchor === "target" ? "TARGET" : simulated ? "DEMO" : "GPS",
    };
    try {
      if (localOnly) throw new Error("local");
      const data = await apiFetch<{ waypoint: WaypointRow }>(
        "/api/waypoints",
        { method: "POST", body: JSON.stringify(body) },
        { timeoutMs: 8000 },
      );
      commit([data.waypoint, ...rows]);
      setName("");
    } catch (err) {
      const text = err instanceof Error ? err.message : "";
      if (text && !/local|401|로그인|서버에 연결|한도|최대/.test(text)) {
        setError(text);
        setBusy(null);
        return;
      }
      if (/한도|최대/.test(text)) {
        setError(text);
        setBusy(null);
        return;
      }
      const row: WaypointRow = {
        id: `local-${Date.now()}`,
        ...body,
        accuracy: body.accuracy ?? null,
        note: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      commit([row, ...rows]);
      setLocalOnly(true);
      setName("");
    } finally {
      setBusy(null);
    }
  }, [accuracy, anchor, commit, localOnly, name, point, rows, simulated, targetLabel, targetPoint, waypointLimit]);

  const remove = useCallback(
    async (row: WaypointRow) => {
      commit(rows.filter((item) => item.id !== row.id));
      if (row.id.startsWith("local-")) return;
      try {
        await apiFetch(`/api/waypoints/${row.id}`, { method: "DELETE" });
      } catch {
        setLocalOnly(true);
      }
    },
    [commit, rows],
  );

  return (
    <Panel
      title="WAYPOINTS"
      code="WPT"
      action={<Badge tone={localOnly ? "amber" : "cyan"}>{localOnly ? "LOCAL" : `${rows.length}${waypointLimit === 0 ? "" : `/${waypointLimit}`}`}</Badge>}
    >
      <div className="flex gap-1.5">
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={40}
          placeholder="이름 (예: 본부, 감시 지점 A)"
          className="input flex-1"
        />
        <select value={anchor} onChange={(event) => setAnchor(event.target.value as "self" | "target")} className="input w-28">
          <option value="self">현재 위치</option>
          <option value="target">타겟 IP</option>
        </select>
      </div>
      <button type="button" disabled={busy === "add" || !point} onClick={() => void add()} className="btn-sm btn mt-2 w-full py-2">
        {busy === "add" ? "SAVING..." : "★ 현재 좌표 저장"}
      </button>

      {error && (
        <div className="mt-3">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}

      <div className="mt-4 space-y-1.5">
        {loading ? (
          <p className="font-mono text-[10px] text-slate-500">LOADING...</p>
        ) : rows.length === 0 ? (
          <EmptyState title="저장된 웨이포인트가 없습니다" hint="현재 GPS 위치나 분석한 타겟을 이름 붙여 저장하세요." />
        ) : (
          rows.map((row) => {
            const distance = point ? haversineMeters(point, row) : null;
            return (
              <div key={row.id} className="rounded-lg border border-line/50 bg-void/40 px-2.5 py-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-[12px] text-slate-200">{row.name}</p>
                    <p className="font-mono text-[9px] uppercase tracking-[0.12em] text-slate-500">
                      {row.source} · {row.latitude.toFixed(4)}, {row.longitude.toFixed(4)}
                      {distance != null ? ` · ${formatDistance(distance)}` : ""}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <button type="button" onClick={() => onFly({ latitude: row.latitude, longitude: row.longitude })} className="btn-ghost btn-sm px-1 text-[10px] text-cyan">
                      이동
                    </button>
                    <button type="button" onClick={() => void remove(row)} className="btn-ghost btn-sm px-1 text-[10px] text-neonSoft">
                      삭제
                    </button>
                  </div>
                </div>
                <p className="mt-0.5 font-mono text-[8px] text-slate-600">{formatDateTime(row.createdAt)}</p>
              </div>
            );
          })
        )}
      </div>
      <p className="mt-2 font-mono text-[9px] leading-relaxed text-slate-600">
        {localOnly ? "이 브라우저(localStorage)에 저장 중입니다." : "로그인 계정에 저장되어 다른 기기에서도 불러올 수 있습니다."} · 플랜 {plan ?? "FREE"}
      </p>
    </Panel>
  );
}
