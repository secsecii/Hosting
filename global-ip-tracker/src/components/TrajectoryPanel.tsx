"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Panel, Badge, EmptyState } from "@/components/ui";
import { downloadText, fileStamp, formatNumber } from "@/lib/client";
import { buildGpx, buildKml, buildRouteCsv, buildRouteJson } from "@/lib/export-formats";
import { formatDistance } from "@/lib/geo";
import type { GeoHierarchy, TrajectoryPoint } from "@/types";

interface TrackSampleLike {
  latitude: number;
  longitude: number;
  accuracy: number | null;
  altitude: number | null;
  speed: number | null;
  heading: number | null;
  timestamp: number;
}

/** Small SVG line chart (no chart library) for speed & accuracy. */
function Sparkline({ values, color, label, unit }: { values: number[]; color: string; label: string; unit: string }) {
  if (values.length < 2) {
    return (
      <div className="rounded-lg border border-line/50 px-2 py-2">
        <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-slate-600">{label}</p>
        <p className="mt-1 font-mono text-[10px] text-slate-500">데이터 부족</p>
      </div>
    );
  }
  const width = 260;
  const height = 54;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const points = values
    .map((value, index) => {
      const x = (index / (values.length - 1)) * width;
      const y = height - ((value - min) / span) * (height - 8) - 4;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <div className="rounded-lg border border-line/50 px-2 py-2">
      <div className="flex items-center justify-between">
        <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-slate-500">{label}</p>
        <p className="font-mono text-[9px] text-slate-500">
          {min.toFixed(1)}–{max.toFixed(1)} {unit}
        </p>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="mt-1 h-[54px] w-full" preserveAspectRatio="none">
        <polyline points={points} fill="none" stroke={color} strokeWidth="1.6" strokeLinejoin="round" />
      </svg>
    </div>
  );
}

/**
 * Trajectory playback & analytics.
 *
 * Replays the timestamped track recorded by the precision engine: scrubber,
 * speed multiplier, speed/accuracy sparklines and 동/읍/면 transitions
 * (reverse-geocoded on demand, at most 12 sample points).
 * Exports the route as GPX / KML / JSON / CSV.
 */
export default function TrajectoryPanel({
  track,
  simulated,
  plan,
  waypoints = [],
  onPlayback,
  onFlyTo,
}: {
  track: TrackSampleLike[];
  simulated: boolean;
  plan: string | null;
  waypoints?: { name: string; latitude: number; longitude: number; note?: string | null }[];
  onPlayback?: (point: { latitude: number; longitude: number } | null) => void;
  onFlyTo?: (point: { latitude: number; longitude: number }) => void;
}) {
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(2);
  const [geoNames, setGeoNames] = useState<Record<number, GeoHierarchy>>({});
  const [geoBusy, setGeoBusy] = useState(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const total = track.length;
  const safeIndex = Math.max(0, Math.min(total - 1, index));
  const point = total > 0 ? track[safeIndex] : null;

  useEffect(() => {
    setIndex((prev) => (total === 0 ? 0 : Math.min(prev, total - 1)));
  }, [total]);

  useEffect(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    if (!playing || total < 2) return;
    timerRef.current = setInterval(() => {
      setIndex((prev) => {
        const next = prev + 1;
        if (next >= total) {
          setPlaying(false);
          return total - 1;
        }
        return next;
      });
    }, Math.max(90, 700 / speed));
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [playing, speed, total]);

  useEffect(() => {
    if (!onPlayback) return;
    onPlayback(point ? { latitude: point.latitude, longitude: point.longitude } : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [point?.latitude, point?.longitude]);

  const stats = useMemo(() => {
    if (total === 0) return null;
    let distance = 0;
    let maxSpeed = 0;
    let accuracySum = 0;
    let accuracyCount = 0;
    for (let i = 1; i < total; i += 1) {
      const a = track[i - 1];
      const b = track[i];
      const dLat = ((b.latitude - a.latitude) * Math.PI) / 180;
      const dLng = ((b.longitude - a.longitude) * Math.PI) / 180;
      const h =
        Math.sin(dLat / 2) ** 2 +
        Math.cos((a.latitude * Math.PI) / 180) * Math.cos((b.latitude * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
      distance += 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
      if (b.speed != null) maxSpeed = Math.max(maxSpeed, b.speed);
    }
    for (const sample of track) {
      if (sample.accuracy != null) {
        accuracySum += sample.accuracy;
        accuracyCount += 1;
      }
    }
    const durationSec = Math.max(0, (track[total - 1].timestamp - track[0].timestamp) / 1000);
    return {
      distance,
      maxSpeed,
      avgAccuracy: accuracyCount ? accuracySum / accuracyCount : null,
      durationSec,
      startedAt: track[0].timestamp,
    };
  }, [track, total]);

  const trajectoryPoints: TrajectoryPoint[] = useMemo(
    () =>
      track.map((sample, i) => ({
        latitude: sample.latitude,
        longitude: sample.longitude,
        accuracy: sample.accuracy,
        altitude: sample.altitude,
        speed: sample.speed,
        heading: sample.heading,
        timestamp: sample.timestamp,
        neighborhood: geoNames[i]?.neighborhood ?? null,
      })),
    [track, geoNames],
  );

  /** Reverse-geocodes up to 12 evenly spaced samples to name the 동 transitions. */
  const fillNeighborhoods = useCallback(async () => {
    if (total === 0 || geoBusy) return;
    setGeoBusy(true);
    const indices = new Set<number>();
    const steps = Math.min(12, total);
    for (let i = 0; i < steps; i += 1) indices.add(Math.round((i / Math.max(1, steps - 1)) * (total - 1)));
    const results: Record<number, GeoHierarchy> = { ...geoNames };
    for (const idx of Array.from(indices)) {
      const sample = track[idx];
      const key = `${sample.latitude.toFixed(4)},${sample.longitude.toFixed(4)}`;
      const cached = Object.values(results).find((geo) => `${geo.latitude.toFixed(4)},${geo.longitude.toFixed(4)}` === key);
      if (cached) {
        results[idx] = cached;
        continue;
      }
      try {
        const response = await fetch(`/api/geocode/reverse?lat=${sample.latitude}&lng=${sample.longitude}&precision=GPS`, {
          cache: "no-store",
        });
        const json = (await response.json()) as { ok: boolean; data?: { result: GeoHierarchy | null } };
        if (json.ok && json.data?.result) results[idx] = json.data.result;
      } catch {
        /* keep coordinates only */
      }
    }
    setGeoNames(results);
    setGeoBusy(false);
  }, [geoBusy, geoNames, total, track]);

  const transitions = useMemo(() => {
    const rows: { index: number; neighborhood: string }[] = [];
    let previous: string | null = null;
    for (const idx of Object.keys(geoNames).map(Number).sort((a, b) => a - b)) {
      const name = geoNames[idx]?.neighborhood;
      if (name && name !== previous) {
        rows.push({ index: idx, neighborhood: name });
        previous = name;
      }
    }
    return rows;
  }, [geoNames]);

  const exportRoute = useCallback(
    (format: "gpx" | "kml" | "json" | "csv") => {
      if (trajectoryPoints.length === 0) return;
      const input = {
        name: `GIP route ${new Date().toISOString().slice(0, 16).replace("T", " ")}`,
        points: trajectoryPoints,
        waypoints,
        plan,
        simulated,
      };
      const stamp = fileStamp();
      if (format === "gpx") downloadText(`gip-route-${stamp}.gpx`, buildGpx(input), "application/gpx+xml");
      if (format === "kml") downloadText(`gip-route-${stamp}.kml`, buildKml(input), "application/vnd.google-earth.kml+xml");
      if (format === "json") downloadText(`gip-route-${stamp}.json`, buildRouteJson(input), "application/json");
      if (format === "csv") downloadText(`gip-route-${stamp}.csv`, buildRouteCsv(input));
    },
    [trajectoryPoints, waypoints, plan, simulated],
  );

  return (
    <Panel
      title="TRAJECTORY PLAYBACK · ANALYTICS"
      code="TRK"
      action={
        <Badge tone={simulated ? "violet" : "cyan"}>
          {total} PTS {simulated ? "· DEMO" : ""}
        </Badge>
      }
    >
      {total === 0 ? (
        <EmptyState
          title="기록된 궤적이 없습니다"
          hint="정밀 추적을 시작하면 초 단위 좌표·속도·고도가 쌓이고, 여기서 재생·내보내기할 수 있습니다."
        />
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <button type="button" onClick={() => setPlaying((prev) => !prev)} className="btn btn-sm btn-primary">
              {playing ? "⏸ 일시정지" : "▶ 재생"}
            </button>
            <button
              type="button"
              onClick={() => {
                setPlaying(false);
                setIndex(0);
              }}
              className="btn btn-sm"
            >
              ⏮ 처음
            </button>
            {[1, 2, 4, 8].map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setSpeed(value)}
                className={`chip ${speed === value ? "border-cyan/60 text-cyan" : ""}`}
              >
                x{value}
              </button>
            ))}
            <span className="ml-auto font-mono text-[10px] text-slate-500">
              {safeIndex + 1} / {total}
            </span>
          </div>

          <input
            type="range"
            min={0}
            max={Math.max(0, total - 1)}
            value={safeIndex}
            onChange={(event) => {
              setPlaying(false);
              setIndex(Number(event.target.value));
            }}
            className="w-full accent-cyan"
            aria-label="궤적 재생 위치"
          />

          {stats && (
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {[
                ["DISTANCE", formatDistance(stats.distance)],
                ["DURATION", stats.durationSec >= 60 ? `${Math.floor(stats.durationSec / 60)}m ${Math.round(stats.durationSec % 60)}s` : `${Math.round(stats.durationSec)}s`],
                ["MAX SPEED", `${(stats.maxSpeed * 3.6).toFixed(1)} km/h`],
                ["AVG ACCURACY", stats.avgAccuracy != null ? `±${stats.avgAccuracy.toFixed(1)} m` : "—"],
              ].map(([label, value]) => (
                <div key={label} className="rounded-lg border border-line/50 bg-void/40 px-2 py-1.5">
                  <p className="kicker">{label}</p>
                  <p className="mt-0.5 font-mono text-[12px] text-slate-100">{value}</p>
                </div>
              ))}
            </div>
          )}

          <div className="grid gap-2 sm:grid-cols-2">
            <Sparkline
              values={track.map((sample) => (sample.speed ?? 0) * 3.6)}
              color="#22d3ee"
              label="SPEED"
              unit="km/h"
            />
            <Sparkline
              values={track.map((sample) => sample.accuracy ?? 0)}
              color="#fbbf24"
              label="ACCURACY"
              unit="m"
            />
          </div>

          {point && (
            <div className="rounded-xl border border-cyan/25 bg-cyan/[0.04] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="kicker text-cyan/80">PLAYHEAD</p>
                <span className="font-mono text-[9px] text-slate-500">
                  {new Date(point.timestamp).toLocaleString("ko-KR", { hour12: false })}
                </span>
              </div>
              <div className="mt-1.5 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                {[
                  ["LAT", point.latitude.toFixed(6)],
                  ["LNG", point.longitude.toFixed(6)],
                  ["SPEED", point.speed != null ? `${(point.speed * 3.6).toFixed(1)} km/h` : "—"],
                  ["ACC", point.accuracy != null ? `±${point.accuracy.toFixed(1)} m` : "—"],
                  ["ALT", point.altitude != null ? `${point.altitude.toFixed(0)} m` : "—"],
                  ["HEADING", point.heading != null ? `${Math.round(point.heading)}°` : "—"],
                  ["동/읍/면", geoNames[safeIndex]?.neighborhood ?? "미조회"],
                ].map(([label, value]) => (
                  <div key={label} className="rounded-lg border border-line/40 px-2 py-1">
                    <p className="font-mono text-[8px] uppercase tracking-[0.16em] text-slate-600">{label}</p>
                    <p className="mt-0.5 font-mono text-[10px] text-slate-200">{value}</p>
                  </div>
                ))}
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {onFlyTo && (
                  <button type="button" onClick={() => onFlyTo({ latitude: point.latitude, longitude: point.longitude })} className="chip">
                    지도에서 보기
                  </button>
                )}
                <button type="button" onClick={() => void fillNeighborhoods()} disabled={geoBusy} className="chip">
                  {geoBusy ? "동 이름 조회 중..." : "동/도로명 채우기"}
                </button>
              </div>
              {transitions.length > 0 && (
                <div className="mt-2 border-t border-line/40 pt-2">
                  <p className="kicker">NEIGHBORHOOD TRANSITIONS</p>
                  <ul className="mt-1 space-y-0.5">
                    {transitions.map((row) => (
                      <li key={`${row.index}-${row.neighborhood}`} className="flex items-center justify-between font-mono text-[10px]">
                        <button type="button" onClick={() => setIndex(row.index)} className="text-cyan hover:underline">
                          {row.neighborhood}
                        </button>
                        <span className="text-slate-600">{new Date(track[row.index].timestamp).toLocaleTimeString("ko-KR", { hour12: false })}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap gap-1.5 border-t border-line/50 pt-2">
            <button type="button" onClick={() => exportRoute("gpx")} className="chip hover:border-mint/60">
              GPX
            </button>
            <button type="button" onClick={() => exportRoute("kml")} className="chip hover:border-cyan/60">
              KML
            </button>
            <button type="button" onClick={() => exportRoute("json")} className="chip hover:border-white/40">
              JSON
            </button>
            <button type="button" onClick={() => exportRoute("csv")} className="chip hover:border-amber/60">
              CSV
            </button>
            <span className="ml-auto font-mono text-[9px] text-slate-600">
              GPX/KML · Google Earth · {formatNumber(total)} POINTS
            </span>
          </div>
        </div>
      )}
    </Panel>
  );
}
