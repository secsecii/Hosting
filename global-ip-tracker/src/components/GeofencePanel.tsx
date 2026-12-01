"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge, ErrorNote, Panel } from "@/components/ui";
import { apiFetch, formatDateTime } from "@/lib/client";
import {
  GEOFENCE_MAX_RADIUS_M,
  GEOFENCE_MIN_RADIUS_M,
  clampRadius,
  evaluateAll,
  type FenceState,
} from "@/lib/geofence";
import { haversineMeters, type GeoPoint } from "@/lib/geo";
import type { GeofenceEventRow, GeofenceRow, PlanId } from "@/types";

const LOCAL_FENCES = "gip:geofences:v1";
const LOCAL_EVENTS = "gip:geofence-events:v1";

export interface FenceOverlay {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  radiusM: number;
  color: string;
  active: boolean;
}

function loadLocal<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function saveLocal(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage blocked — the session keeps working in memory */
  }
}

const COLOR_POOL = ["#22d3ee", "#a78bfa", "#fbbf24", "#34d399", "#f472b6"];

/**
 * Geofence monitor.
 *
 * Fences are stored in PostgreSQL when signed in; in a static/guest environment
 * they fall back to localStorage so the evaluation still works. Enter/exit events
 * are decided locally with an accuracy-aware hysteresis band (`src/lib/geofence.ts`)
 * and mirrored to `/api/geofences/[id]/events` for an auditable log.
 */
export default function GeofencePanel({
  point,
  accuracy,
  simulated,
  targetPoint,
  plan,
  geofenceLimit,
  onFences,
}: {
  point: GeoPoint | null;
  accuracy: number | null;
  simulated: boolean;
  targetPoint: GeoPoint | null;
  plan: PlanId | null;
  geofenceLimit: number;
  onFences: (fences: FenceOverlay[]) => void;
}) {
  const [fences, setFences] = useState<GeofenceRow[]>([]);
  const [events, setEvents] = useState<GeofenceEventRow[]>([]);
  const [states, setStates] = useState<Record<string, FenceState>>({});
  const [name, setName] = useState("관제 구역");
  const [radius, setRadius] = useState(100);
  const [anchor, setAnchor] = useState<"self" | "target">("self");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [localOnly, setLocalOnly] = useState(false);

  const statesRef = useRef<Record<string, FenceState>>({});
  const evaluatedRef = useRef<string>("");

  const persistFences = useCallback((next: GeofenceRow[]) => {
    setFences(next);
    saveLocal(LOCAL_FENCES, next);
    onFences(
      next
        .filter((fence) => fence.active)
        .map((fence) => ({
          id: fence.id,
          name: fence.name,
          latitude: fence.latitude,
          longitude: fence.longitude,
          radiusM: fence.radiusM,
          color: fence.color,
          active: fence.active,
        })),
    );
  }, [onFences]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await apiFetch<{ fences: GeofenceRow[]; events: GeofenceEventRow[] }>(
          "/api/geofences",
          undefined,
          { timeoutMs: 8000 },
        );
        if (cancelled) return;
        setFences(data.fences);
        setEvents(data.events);
        setLocalOnly(false);
        onFences(
          data.fences
            .filter((fence) => fence.active)
            .map((fence) => ({
              id: fence.id,
              name: fence.name,
              latitude: fence.latitude,
              longitude: fence.longitude,
              radiusM: fence.radiusM,
              color: fence.color,
              active: fence.active,
            })),
        );
      } catch {
        if (cancelled) return;
        const local = loadLocal<GeofenceRow[]>(LOCAL_FENCES, []);
        const localEvents = loadLocal<GeofenceEventRow[]>(LOCAL_EVENTS, []);
        setFences(local);
        setEvents(localEvents);
        setLocalOnly(true);
        onFences(
          local
            .filter((fence) => fence.active)
            .map((fence) => ({
              id: fence.id,
              name: fence.name,
              latitude: fence.latitude,
              longitude: fence.longitude,
              radiusM: fence.radiusM,
              color: fence.color,
              active: fence.active,
            })),
        );
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [onFences]);

  const addFence = useCallback(async () => {
    const origin = anchor === "target" ? targetPoint : point;
    if (!origin) {
      setError(anchor === "target" ? "타겟 IP를 먼저 분석하세요." : "GPS 위치를 먼저 확보하세요 (DEMO GPS 가능).");
      return;
    }
    if (geofenceLimit !== 0 && fences.length >= geofenceLimit) {
      setError(`${planOfName(plan)} 플랜은 지오펜스 ${geofenceLimit}개까지 저장할 수 있습니다.`);
      return;
    }
    setBusy("add");
    setError(null);
    setMessage(null);
    const color = COLOR_POOL[fences.length % COLOR_POOL.length];
    const body = {
      name: name.trim() || "관제 구역",
      latitude: origin.latitude,
      longitude: origin.longitude,
      radiusM: clampRadius(radius),
      color,
      active: true,
    };
    try {
      if (localOnly) throw new Error("local");
      const data = await apiFetch<{ fence: GeofenceRow }>(
        "/api/geofences",
        { method: "POST", body: JSON.stringify(body) },
        { timeoutMs: 8000 },
      );
      persistFences([data.fence, ...fences]);
      setMessage(`'${data.fence.name}' 지오펜스(${data.fence.radiusM}m)를 추가했습니다.`);
    } catch (err) {
      const text = err instanceof Error ? err.message : "";
      if (text && !/local|401|로그인|서버에 연결/.test(text)) {
        setError(text);
        setBusy(null);
        return;
      }
      const fence: GeofenceRow = {
        id: `local-${Date.now()}`,
        ...body,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      persistFences([fence, ...fences]);
      setLocalOnly(true);
      setMessage("지오펜스를 이 브라우저에 저장했습니다 (로그인하면 서버에 보관됩니다).");
    } finally {
      setBusy(null);
    }
  }, [anchor, fences, geofenceLimit, localOnly, name, persistFences, plan, point, radius, targetPoint]);

  const toggleFence = useCallback(
    async (fence: GeofenceRow) => {
      const next = { ...fence, active: !fence.active };
      persistFences(fences.map((item) => (item.id === fence.id ? next : item)));
      if (!fence.id.startsWith("local-")) {
        try {
          await apiFetch(`/api/geofences/${fence.id}`, {
            method: "PATCH",
            body: JSON.stringify({ active: next.active }),
          });
        } catch {
          setLocalOnly(true);
        }
      }
    },
    [fences, persistFences],
  );

  const removeFence = useCallback(
    async (fence: GeofenceRow) => {
      persistFences(fences.filter((item) => item.id !== fence.id));
      setEvents((prev) => prev.filter((event) => event.geofenceId !== fence.id));
      if (!fence.id.startsWith("local-")) {
        try {
          await apiFetch(`/api/geofences/${fence.id}`, { method: "DELETE" });
        } catch {
          setLocalOnly(true);
        }
      }
    },
    [fences, persistFences],
  );

  // --- real-time enter/exit evaluation ------------------------------------
  useEffect(() => {
    if (!point || fences.length === 0) return;
    const signature = `${point.latitude.toFixed(6)}:${point.longitude.toFixed(6)}:${Math.round(accuracy ?? 0)}:${fences.length}`;
    if (signature === evaluatedRef.current) return;
    evaluatedRef.current = signature;

    const results = evaluateAll(
      fences.map((fence) => ({ ...fence, active: fence.active })),
      point,
      accuracy,
      statesRef.current,
    );

    const nextStates: Record<string, FenceState> = { ...statesRef.current };
    for (const result of results) nextStates[result.fenceId] = result.state;
    statesRef.current = nextStates;
    setStates(nextStates);

    const transitions = results.filter((result) => result.event);
    if (transitions.length === 0) return;

    const occurredAt = new Date().toISOString();
    const created: GeofenceEventRow[] = transitions.map((transition) => {
      const fence = fences.find((item) => item.id === transition.fenceId);
      return {
        id: `evt-${transition.fenceId}-${occurredAt}`,
        geofenceId: transition.fenceId,
        fenceName: fence?.name ?? "지오펜스",
        type: transition.event as "ENTER" | "EXIT",
        latitude: point.latitude,
        longitude: point.longitude,
        distanceM: Math.round(transition.distanceM),
        accuracy: accuracy ?? null,
        source: simulated ? "DEMO" : "GPS",
        occurredAt,
      };
    });

    setEvents((prev) => {
      const next = [...created, ...prev].slice(0, 80);
      saveLocal(LOCAL_EVENTS, next);
      return next;
    });

    for (const event of created) {
      if (event.geofenceId.startsWith("local-")) continue;
      void apiFetch(`/api/geofences/${event.geofenceId}/events`, {
        method: "POST",
        body: JSON.stringify({
          type: event.type,
          latitude: event.latitude,
          longitude: event.longitude,
          distanceM: event.distanceM ?? undefined,
          accuracy: event.accuracy ?? undefined,
          source: event.source as "GPS" | "DEMO",
          occurredAt,
        }),
      }).catch(() => setLocalOnly(true));
    }
    setMessage(`${created.map((event) => `${event.fenceName} ${event.type === "ENTER" ? "진입" : "이탈"}`).join(" · ")} 감지`);
  }, [accuracy, fences, point, simulated]);

  const nearby = useMemo(() => {
    if (!point) return null;
    return fences.map((fence) => ({
      id: fence.id,
      distanceM: haversineMeters(point, fence),
      state: states[fence.id] ?? (haversineMeters(point, fence) <= fence.radiusM ? "INSIDE" : "OUTSIDE"),
    }));
  }, [fences, point, states]);

  return (
    <Panel
      title="GEOFENCE MONITOR"
      code="GEO"
      action={<Badge tone={localOnly ? "amber" : "cyan"}>{localOnly ? "LOCAL" : `${fences.length}${geofenceLimit === 0 ? "" : `/${geofenceLimit}`}`}</Badge>}
    >
      <p className="text-[11px] leading-relaxed text-slate-500">
        반경 10m~1000m 지오펜스를 지도에 만들고, 진입·이탈을 실시간으로 감지해 기록합니다. 경계 판정에는 GPS 정확도만큼의
        히스테리시스가 적용되어 경계선 흔들림으로 인한 중복 이벤트를 막습니다.
      </p>

      <div className="mt-3 space-y-2">
        <div className="flex gap-1.5">
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={40}
            placeholder="지오펜스 이름"
            className="input flex-1"
          />
          <select value={anchor} onChange={(event) => setAnchor(event.target.value as "self" | "target")} className="input w-28">
            <option value="self">현재 위치</option>
            <option value="target">타겟 IP</option>
          </select>
        </div>

        <div>
          <div className="flex items-center justify-between">
            <span className="kicker">RADIUS</span>
            <span className="font-mono text-[11px] text-cyan">{radius} m</span>
          </div>
          <input
            type="range"
            min={GEOFENCE_MIN_RADIUS_M}
            max={GEOFENCE_MAX_RADIUS_M}
            step={5}
            value={radius}
            onChange={(event) => setRadius(Number(event.target.value))}
            className="mt-1 w-full accent-[#22d3ee]"
          />
          <div className="mt-1 flex flex-wrap gap-1">
            {[10, 25, 50, 100, 250, 500, 1000].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setRadius(preset)}
                className={`chip ${radius === preset ? "border-cyan/60 text-cyan" : ""}`}
              >
                {preset}m
              </button>
            ))}
          </div>
        </div>

        <button type="button" disabled={busy === "add" || !point} onClick={() => void addFence()} className="btn-primary btn-sm w-full py-2">
          {busy === "add" ? "CREATING..." : "+ 지오펜스 추가"}
        </button>
      </div>

      {error && (
        <div className="mt-3">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}
      {message && <p className="mt-2 text-[10px] leading-relaxed text-mint">{message}</p>}

      <div className="mt-4 border-t border-line/50 pt-3">
        <p className="kicker">ACTIVE FENCES</p>
        {loading ? (
          <p className="mt-2 font-mono text-[10px] text-slate-500">LOADING...</p>
        ) : fences.length === 0 ? (
          <p className="mt-2 text-[11px] text-slate-500">아직 지오펜스가 없습니다. 현재 위치에서 반경을 정해 추가해 보세요.</p>
        ) : (
          <ul className="mt-2 space-y-1.5">
            {fences.map((fence) => {
              const info = nearby?.find((item) => item.id === fence.id);
              const inside = info?.state === "INSIDE";
              return (
                <li key={fence.id} className="rounded-lg border border-line/50 bg-void/40 px-2.5 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: fence.color, boxShadow: `0 0 8px ${fence.color}` }} />
                      <span className="truncate text-[12px] text-slate-200">{fence.name}</span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <Badge tone={fence.active ? (inside ? "mint" : "slate") : "amber"}>
                        {fence.active ? (inside ? "INSIDE" : "OUTSIDE") : "PAUSED"}
                      </Badge>
                      <button type="button" onClick={() => void toggleFence(fence)} className="btn-ghost btn-sm px-1 text-[10px]">
                        {fence.active ? "끄기" : "켜기"}
                      </button>
                      <button type="button" onClick={() => void removeFence(fence)} className="btn-ghost btn-sm px-1 text-[10px] text-neonSoft">
                        삭제
                      </button>
                    </div>
                  </div>
                  <p className="mt-1 font-mono text-[9px] uppercase tracking-[0.12em] text-slate-500">
                    R {fence.radiusM}m · {info ? `${Math.round(info.distanceM)}m 떨어짐` : "위치 대기"} · {fence.latitude.toFixed(4)}, {fence.longitude.toFixed(4)}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="mt-4 border-t border-line/50 pt-3">
        <div className="flex items-center justify-between">
          <p className="kicker">EVENT LOG</p>
          <span className="font-mono text-[9px] text-slate-600">{events.length} events</span>
        </div>
        {events.length === 0 ? (
          <p className="mt-2 text-[11px] text-slate-500">진입/이탈 이벤트가 아직 없습니다.</p>
        ) : (
          <ul className="mt-2 max-h-44 space-y-1 overflow-auto pr-1">
            {events.slice(0, 30).map((event) => (
              <li key={event.id} className="flex items-center justify-between gap-2 border-b border-line/30 py-1 last:border-0">
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className={`font-mono text-[9px] ${event.type === "ENTER" ? "text-mint" : "text-amber"}`}>
                    {event.type === "ENTER" ? "→ IN" : "← OUT"}
                  </span>
                  <span className="truncate text-[11px] text-slate-300">{event.fenceName ?? "지오펜스"}</span>
                </span>
                <span className="shrink-0 font-mono text-[9px] text-slate-500">
                  {event.distanceM != null ? `${Math.round(event.distanceM)}m · ` : ""}
                  {formatDateTime(event.occurredAt)}
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 font-mono text-[9px] leading-relaxed text-slate-600">
          이벤트는 이 기기에서 계산됩니다. {localOnly ? "현재 브라우저에만 저장 중입니다." : "로그인 계정의 서버 로그에도 기록됩니다."}
        </p>
      </div>
    </Panel>
  );
}

function planOfName(plan: PlanId | null): string {
  if (plan === "PREMIUM_PLUS") return "PREMIUM+";
  if (plan === "PRO") return "PRO";
  return "FREE";
}
