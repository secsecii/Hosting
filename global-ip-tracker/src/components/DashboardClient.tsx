"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import TopBar from "@/components/TopBar";
import BootScreen from "@/components/BootScreen";
import GlobalMap, {
  escapeHtml,
  type MapArc,
  type MapMarker,
  type MapRing,
  type MapTrail,
} from "@/components/GlobalMap";
import BatchPanel from "@/components/BatchPanel";
import BillingCenter from "@/components/BillingCenter";
import GeofencePanel, { type FenceOverlay } from "@/components/GeofencePanel";
import WaypointsPanel from "@/components/WaypointsPanel";
import AnnouncementBanner from "@/components/AnnouncementBanner";
import GeoHierarchyCard from "@/components/GeoHierarchyCard";
import NetworkIntelPanel from "@/components/NetworkIntelPanel";
import QuotaMeter from "@/components/QuotaMeter";
import TrajectoryPanel from "@/components/TrajectoryPanel";
import { Badge, CopyButton, EmptyState, ErrorNote, Panel, Spinner } from "@/components/ui";
import { apiFetch, downloadJson, downloadText, fileStamp, formatNumber, riskTone } from "@/lib/client";
import { buildReportCsv } from "@/lib/csv";
import { probeDualStack, type DualStackProbe } from "@/lib/ip-probe";
import {
  ACCURACY_BANDS,
  accuracyGrade,
  bearingDegrees,
  estimateHdop,
  formatBearing,
  formatDistance,
  haversineMeters,
  lockState,
  metersPerSecondToKmh,
  riskColor,
  signalQuality,
  type GeoPoint,
} from "@/lib/geo";
import { usePrecisionTracking } from "@/lib/usePrecisionTracking";
import { MAP_ZOOM, canExport, planOf } from "@/lib/plans";
import type {
  BatchTarget,
  BillingStatusResponse,
  DailyQuota,
  GeoHierarchy,
  GroupSummary,
  IpMeResponse,
  IpRecord,
  PlanId,
  SettingsResponse,
} from "@/types";

const IP_APPROX_RADIUS_M = 15_000;

function flagOf(countryCode: string | null): string {
  if (!countryCode || countryCode.length !== 2) return "🏳️";
  return String.fromCodePoint(
    ...countryCode.toUpperCase().split("").map((char) => 127397 + char.charCodeAt(0)),
  );
}

function Coordinate({ value, label }: { value: number | null | undefined; label: string }) {
  return (
    <div className="flex items-center justify-between border-b border-line/40 py-1.5 last:border-0">
      <span className="kicker">{label}</span>
      <span className="font-mono text-xs tabular-nums text-slate-200">
        {typeof value === "number" ? value.toFixed(4) : "—"}
      </span>
    </div>
  );
}

function IpFacts({ record }: { record: IpRecord }) {
  return (
    <div className="space-y-0.5">
      <div className="flex items-center justify-between gap-3 border-b border-line/40 py-2">
        <span className="kicker">IP ADDRESS</span>
        <span className="truncate font-mono text-sm text-slate-100">{record.ip}</span>
      </div>
      <div className="flex items-center justify-between border-b border-line/40 py-2">
        <span className="kicker">LOCATION</span>
        <span className="text-right text-xs text-slate-200">
          {flagOf(record.countryCode)} {[record.city, record.region, record.country].filter(Boolean).join(", ") || "—"}
        </span>
      </div>
      {record.geo && (
        <div className="flex items-center justify-between border-b border-line/40 py-2">
          <span className="kicker">동/읍/면</span>
          <span className="max-w-[60%] text-right text-xs text-cyan/90">{record.geo.neighborhood ?? record.geo.district ?? "—"}</span>
        </div>
      )}
      <div className="flex items-center justify-between border-b border-line/40 py-2">
        <span className="kicker">ISP / ORG</span>
        <span className="max-w-[60%] truncate text-right text-xs text-slate-200">{record.isp ?? record.org ?? "—"}</span>
      </div>
      <div className="flex items-center justify-between border-b border-line/40 py-2">
        <span className="kicker">ASN</span>
        <span className="font-mono text-xs text-slate-200">{record.asn ?? "—"}</span>
      </div>
      <div className="flex items-center justify-between border-b border-line/40 py-2">
        <span className="kicker">TIMEZONE</span>
        <span className="font-mono text-xs text-slate-200">{record.timezone ?? "—"}</span>
      </div>
      <Coordinate label="LATITUDE" value={record.latitude} />
      <Coordinate label="LONGITUDE" value={record.longitude} />
      <div className="flex flex-wrap items-center gap-1.5 pt-3">
        {record.vpn && <Badge tone="red">VPN</Badge>}
        {record.proxy && <Badge tone="red">PROXY</Badge>}
        {record.tor && <Badge tone="red">TOR</Badge>}
        {record.hosting && <Badge tone="amber">HOSTING</Badge>}
        {!record.vpn && !record.proxy && !record.tor && !record.hosting && <Badge tone="mint">CLEAN SIGNAL</Badge>}
        <Badge tone={riskTone(record.riskScore)}>RISK {record.riskScore}</Badge>
        <Badge>IPV{record.version}</Badge>
        <Badge tone="cyan">{record.lookupMs} ms</Badge>
      </div>
    </div>
  );
}

/** 0–100 risk gauge bar. */
function RiskGauge({ score, label }: { score: number; label?: string }) {
  const clamped = Math.max(0, Math.min(100, score));
  return (
    <div>
      <div className="flex items-center justify-between font-mono text-[10px] text-slate-500">
        <span>{label ?? "RISK"}</span>
        <span className="tabular-nums" style={{ color: riskColor(clamped) }}>
          {clamped} / 100
        </span>
      </div>
      <div className="relative mt-1.5 h-2 overflow-hidden rounded-full border border-line/70 bg-void/70">
        <div
          className="absolute inset-y-0 left-0 rounded-full"
          style={{
            width: `${clamped}%`,
            background: "linear-gradient(90deg,#34d399,#fbbf24 55%,#ef4444)",
            boxShadow: `0 0 14px ${riskColor(clamped)}55`,
          }}
        />
        <div className="absolute inset-y-0 left-[25%] w-px bg-line/80" />
        <div className="absolute inset-y-0 left-[60%] w-px bg-line/80" />
      </div>
      <div className="mt-1 flex justify-between font-mono text-[8px] uppercase tracking-[0.16em] text-slate-600">
        <span>clean</span>
        <span>watch</span>
        <span>hostile</span>
      </div>
    </div>
  );
}

function Metric({ label, value, hint, tone = "text-slate-100" }: { label: string; value: string; hint?: string; tone?: string }) {
  return (
    <div className="rounded-lg border border-line/50 bg-void/40 px-2.5 py-2">
      <p className="font-mono text-[8px] uppercase tracking-[0.18em] text-slate-500">{label}</p>
      <p className={`mt-0.5 font-mono text-[13px] tabular-nums ${tone}`}>{value}</p>
      {hint && <p className="font-mono text-[8px] uppercase tracking-[0.12em] text-slate-600">{hint}</p>}
    </div>
  );
}

interface HistoryEntry {
  ip: string;
  risk: number;
  countryCode: string | null;
  city: string | null;
  /** v3: 동/읍/면 from reverse geocoding (null until resolved). */
  neighborhood?: string | null;
  at: string;
}

export default function DashboardClient() {
  const { data: session } = useSession();
  const [booting, setBooting] = useState(true);
  const [ipData, setIpData] = useState<IpMeResponse | null>(null);
  const [ipError, setIpError] = useState<string | null>(null);
  const [loadingIp, setLoadingIp] = useState(true);
  const [groups, setGroups] = useState<GroupSummary[]>([]);
  const [groupsLoading, setGroupsLoading] = useState(true);
  const [settings, setSettings] = useState<SettingsResponse | null>(null);
  const [family, setFamily] = useState<"primary" | "ipv4" | "ipv6">("primary");
  const [today, setToday] = useState("");

  const [analyzeInput, setAnalyzeInput] = useState("");
  const [analyzeResult, setAnalyzeResult] = useState<IpRecord | null>(null);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [history, setHistory] = useState<HistoryEntry[]>([]);

  const [creating, setCreating] = useState(false);
  const [newGroup, setNewGroup] = useState({ name: "", description: "" });
  const [createError, setCreateError] = useState<string | null>(null);
  const [joinCode, setJoinCode] = useState("");
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joinInfo, setJoinInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [probe, setProbe] = useState<DualStackProbe | null>(null);
  const [probing, setProbing] = useState(false);
  const [showRings, setShowRings] = useState(true);
  const [showTrail, setShowTrail] = useState(true);
  const [markersVisible, setMarkersVisible] = useState(true);
  const [mapFocus, setMapFocus] = useState<"self" | "target">("self");
  const [exportedAt, setExportedAt] = useState<string | null>(null);

  const bootStarted = useRef(false);
  const probeStarted = useRef(false);
  const tracker = usePrecisionTracking();

  /* --- v2 additions ------------------------------------------------------- */
  const [opsTab, setOpsTab] = useState<"billing" | "batch" | "geofence" | "waypoints" | "trajectory">("geofence");
  const [billing, setBilling] = useState<BillingStatusResponse | null>(null);
  const [fences, setFences] = useState<FenceOverlay[]>([]);
  const [batchPins, setBatchPins] = useState<{ ip: string; point: GeoPoint }[]>([]);
  const [batchTargets, setBatchTargets] = useState<BatchTarget[]>([]);
  const [externalFocus, setExternalFocus] = useState<{ point: GeoPoint; at: number } | null>(null);
  const [zoomLevel, setZoomLevel] = useState(3.2);
  const [zoomRequest, setZoomRequest] = useState<{ value: number; at: number } | null>(null);
  const [autoFollowZoom, setAutoFollowZoom] = useState(true);

  /* --- v3 additions ------------------------------------------------------- */
  const [ipGeo, setIpGeo] = useState<GeoHierarchy | null>(null);
  const [ipGeoLoading, setIpGeoLoading] = useState(false);
  const [targetGeo, setTargetGeo] = useState<GeoHierarchy | null>(null);
  const [mapPick, setMapPick] = useState<{
    point: GeoPoint;
    geo: GeoHierarchy | null;
    loading: boolean;
    error: string | null;
  } | null>(null);
  const [playbackPoint, setPlaybackPoint] = useState<GeoPoint | null>(null);
  /** v3.1.0 — 오늘 IP 추적 한도 (FREE 10 · 프리미엄 30). */
  const [quota, setQuota] = useState<DailyQuota | null>(null);

  const loadBilling = useCallback(async () => {
    try {
      const data = await apiFetch<BillingStatusResponse>("/api/billing/status", undefined, { timeoutMs: 8000 });
      setBilling(data);
    } catch {
      setBilling(null);
    }
  }, []);

  const handleFences = useCallback((next: FenceOverlay[]) => setFences(next), []);

  const handleBatchPins = useCallback((targets: BatchTarget[], points: GeoPoint[]) => {
    setBatchTargets(targets);
    setBatchPins(
      points.map((point, index) => ({
        ip: targets.filter((target) => target.record)[index]?.ip ?? `IP ${index + 1}`,
        point,
      })),
    );
  }, []);

  const flyToPoint = useCallback((point: GeoPoint) => {
    setMapFocus("self");
    setExternalFocus({ point, at: Date.now() });
  }, []);

  useEffect(() => {
    void loadBilling();
  }, [loadBilling]);

  useEffect(() => {
    if (bootStarted.current) return;
    bootStarted.current = true;
    const seen = (() => {
      try {
        return typeof window !== "undefined" && sessionStorage.getItem("gip:booted") === "1";
      } catch {
        return false;
      }
    })();
    if (seen) {
      setBooting(false);
      return;
    }
    // Safety net: never leave the dashboard hidden behind the boot animation.
    const timer = setTimeout(() => {
      try {
        sessionStorage.setItem("gip:booted", "1");
      } catch {
        /* storage blocked — boot timer still releases the dashboard */
      }
      setBooting(false);
    }, 3500);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    setToday(new Date().toISOString().slice(0, 10));
  }, []);

  const loadIp = useCallback(async () => {
    setLoadingIp(true);
    setIpError(null);
    try {
      const data = await apiFetch<IpMeResponse>("/api/ip/me", undefined, { timeoutMs: 12000 });
      setIpData(data);
      setFamily(data.ipv4?.success ? "ipv4" : data.ipv6?.success ? "ipv6" : "primary");
    } catch (error) {
      setIpError(error instanceof Error ? error.message : "IP 정보를 불러오지 못했습니다.");
    } finally {
      setLoadingIp(false);
    }
  }, []);

  const runProbe = useCallback(async () => {
    setProbing(true);
    try {
      const result = await probeDualStack();
      setProbe(result);
    } finally {
      setProbing(false);
    }
  }, []);

  const loadGroups = useCallback(async () => {
    setGroupsLoading(true);
    try {
      const data = await apiFetch<{ groups: GroupSummary[] }>("/api/groups");
      setGroups(data.groups);
    } catch {
      setGroups([]);
    } finally {
      setGroupsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadIp();
    void loadGroups();
    apiFetch<SettingsResponse>("/api/settings")
      .then(setSettings)
      .catch(() => setSettings(null));
  }, [loadIp, loadGroups]);

  useEffect(() => {
    if (probeStarted.current) return;
    probeStarted.current = true;
    void runProbe();
  }, [runProbe]);

  const displayRecord = useMemo(() => {
    if (!ipData) return null;
    if (family === "ipv4") return ipData.ipv4 ?? ipData.primary;
    if (family === "ipv6") return ipData.ipv6 ?? ipData.primary;
    return ipData.primary;
  }, [ipData, family]);

  const ipPoint = useMemo<GeoPoint | null>(() => {
    if (!displayRecord || typeof displayRecord.latitude !== "number" || typeof displayRecord.longitude !== "number") {
      return null;
    }
    return { latitude: displayRecord.latitude, longitude: displayRecord.longitude };
  }, [displayRecord]);

  const targetPoint = useMemo<GeoPoint | null>(() => {
    if (!analyzeResult || typeof analyzeResult.latitude !== "number" || typeof analyzeResult.longitude !== "number") {
      return null;
    }
    return { latitude: analyzeResult.latitude, longitude: analyzeResult.longitude };
  }, [analyzeResult]);

  const gpsPoint = useMemo<GeoPoint | null>(() => {
    if (!tracker.sample) return null;
    return { latitude: tracker.sample.latitude, longitude: tracker.sample.longitude };
  }, [tracker.sample]);

  const myPoint = gpsPoint ?? ipPoint;

  const grade = useMemo(() => {
    if (tracker.sample) {
      return accuracyGrade(tracker.sample.accuracy, { simulated: tracker.simulated });
    }
    if (ipPoint) return accuracyGrade(null, { source: "ip" });
    return accuracyGrade(null);
  }, [tracker.sample, tracker.simulated, ipPoint]);

  const lock = useMemo(
    () => lockState(tracker.sample?.accuracy ?? null, { simulated: tracker.simulated }),
    [tracker.sample?.accuracy, tracker.simulated],
  );
  const signal = useMemo(() => signalQuality(tracker.sample?.accuracy ?? null), [tracker.sample?.accuracy]);
  const hdop = useMemo(
    () => estimateHdop(tracker.sample?.accuracy ?? null),
    [tracker.sample?.accuracy],
  );
  const activePlan = billing?.plan ?? null;
  const planDefinition = planOf(activePlan);
  const batchLimit = billing?.batchLimit ?? planDefinition.batchLimit;

  const targetLink = useMemo(() => {
    if (!myPoint || !targetPoint) return null;
    return {
      distanceM: haversineMeters(myPoint, targetPoint),
      bearing: bearingDegrees(myPoint, targetPoint),
    };
  }, [myPoint, targetPoint]);

  const gpsToIpOffset = useMemo(() => {
    if (!gpsPoint || !ipPoint) return null;
    return haversineMeters(gpsPoint, ipPoint);
  }, [gpsPoint, ipPoint]);

  const zoneCenter = useMemo<[number, number] | null>(() => {
    if (externalFocus) return [externalFocus.point.longitude, externalFocus.point.latitude];
    if (mapFocus === "target" && targetPoint) return [targetPoint.longitude, targetPoint.latitude];
    if (gpsPoint) return [gpsPoint.longitude, gpsPoint.latitude];
    if (ipPoint) return [ipPoint.longitude, ipPoint.latitude];
    return null;
  }, [mapFocus, targetPoint, gpsPoint, ipPoint, externalFocus]);

  const markers = useMemo<MapMarker[]>(() => {
    if (!markersVisible) return [];
    const list: MapMarker[] = [];
    if (ipPoint && displayRecord) {
      list.push({
        id: "ip-self",
        latitude: ipPoint.latitude,
        longitude: ipPoint.longitude,
        color: "#ef4444",
        label: "YOU · IP",
        kind: "self-ip",
        popupHtml: `<div style="font-family:ui-monospace,monospace;font-size:11px;line-height:1.7">
          <div style="color:#ef4444;letter-spacing:.18em;font-size:9px;margin-bottom:6px">IP-BASED LOCATION</div>
          <div style="color:#e2e8f0;font-weight:600">${escapeHtml(displayRecord.ip)}</div>
          <div style="color:#94a3b8">${escapeHtml([displayRecord.city, displayRecord.country].filter(Boolean).join(", ") || "Unknown")}</div>
          <div style="color:#94a3b8">${escapeHtml(displayRecord.isp ?? "")}</div>
          <div style="color:#64748b;margin-top:6px">${ipPoint.latitude.toFixed(4)}, ${ipPoint.longitude.toFixed(4)}</div>
          <div style="color:#fbbf24;margin-top:4px">추정 반경 ~15 km</div>
        </div>`,
      });
    }
    if (gpsPoint && tracker.sample) {
      const prefix = tracker.simulated ? "[SIMULATED] " : "";
      list.push({
        id: "gps-self",
        latitude: gpsPoint.latitude,
        longitude: gpsPoint.longitude,
        color: tracker.simulated ? "#a78bfa" : "#22d3ee",
        label: `${prefix}YOU · GPS`,
        kind: "self-gps",
        popupHtml: `<div style="font-family:ui-monospace,monospace;font-size:11px;line-height:1.7">
          <div style="color:${tracker.simulated ? "#a78bfa" : "#22d3ee"};letter-spacing:.18em;font-size:9px;margin-bottom:6px">
            ${tracker.simulated ? "[SIMULATED] DEMO GPS" : "GPS LOCATION"}
          </div>
          <div style="color:#94a3b8">Accuracy ±${Math.round(tracker.sample.accuracy ?? 0)} m · ${grade.grade}</div>
          <div style="color:#94a3b8">${tracker.sample.speed != null ? `${(tracker.sample.speed * 3.6).toFixed(1)} km/h` : "속도 —"}</div>
          <div style="color:#64748b;margin-top:6px">${gpsPoint.latitude.toFixed(5)}, ${gpsPoint.longitude.toFixed(5)}</div>
          ${tracker.simulated ? '<div style="color:#fbbf24;margin-top:4px">실제 GPS가 아닌 데모 궤적입니다</div>' : ""}
        </div>`,
      });
    }
    if (targetPoint && analyzeResult) {
      list.push({
        id: "target",
        latitude: targetPoint.latitude,
        longitude: targetPoint.longitude,
        color: "#f59e0b",
        label: `TARGET · ${analyzeResult.ip}`,
        kind: "target",
        popupHtml: `<div style="font-family:ui-monospace,monospace;font-size:11px;line-height:1.7">
          <div style="color:#f59e0b;letter-spacing:.18em;font-size:9px;margin-bottom:6px">TARGET</div>
          <div style="color:#e2e8f0;font-weight:600">${escapeHtml(analyzeResult.ip)}</div>
          <div style="color:#94a3b8">${escapeHtml([analyzeResult.city, analyzeResult.country].filter(Boolean).join(", ") || "Unknown")}</div>
          ${targetLink ? `<div style="color:#22d3ee;margin-top:4px">${formatDistance(targetLink.distanceM)} · ${formatBearing(targetLink.bearing)}</div>` : ""}
        </div>`,
      });
    }
    // v2: batch analysis pins (orange ring, labelled with the IP).
    batchPins.forEach((pin) => {
      const target = batchTargets.find((item) => item.ip === pin.ip);
      list.push({
        id: `batch:${pin.ip}`,
        latitude: pin.point.latitude,
        longitude: pin.point.longitude,
        color: "#fb923c",
        label: `BATCH · ${pin.ip}`,
        kind: "target",
        popupHtml: `<div style="font-family:ui-monospace,monospace;font-size:11px;line-height:1.7">
          <div style="color:#fb923c;letter-spacing:.18em;font-size:9px;margin-bottom:6px">BATCH TARGET</div>
          <div style="color:#e2e8f0;font-weight:600">${escapeHtml(pin.ip)}</div>
          ${target?.record ? `<div style="color:#94a3b8">${escapeHtml([target.record.city, target.record.country].filter(Boolean).join(", ") || "Unknown")}</div>
          <div style="color:#94a3b8">${escapeHtml(target.record.isp ?? "—")}</div>
          <div style="color:${riskColor(target.record.riskScore)};margin-top:4px">RISK ${target.record.riskScore}</div>` : ""}
        </div>`,
      });
    });
    return list;
  }, [markersVisible, ipPoint, displayRecord, gpsPoint, tracker.sample, tracker.simulated, grade.grade, targetPoint, analyzeResult, targetLink, batchPins, batchTargets]);

  /** Playhead marker while the trajectory panel is scrubbing. */
  const playbackMarkers = useMemo<MapMarker[]>(() => {
    if (!playbackPoint) return [];
    return [
      {
        id: "trajectory-playhead",
        longitude: playbackPoint.longitude,
        latitude: playbackPoint.latitude,
        color: "#22d3ee",
        label: "PLAY",
        kind: "search",
        popupHtml: `<div style="font-family:monospace;font-size:11px">궤적 재생 지점<br/>${playbackPoint.latitude.toFixed(5)}, ${playbackPoint.longitude.toFixed(5)}</div>`,
      },
    ];
  }, [playbackPoint]);

  const rings = useMemo<MapRing[]>(() => {
    if (!showRings) return [];
    const list: MapRing[] = [];
    if (ipPoint) {
      list.push({
        id: "ip-ring",
        latitude: ipPoint.latitude,
        longitude: ipPoint.longitude,
        radiusMeters: IP_APPROX_RADIUS_M,
        color: "#ef4444",
        opacity: 0.06,
        label: "IP ~15km",
      });
    }
    if (gpsPoint && tracker.sample) {
      list.push({
        id: "gps-ring",
        latitude: gpsPoint.latitude,
        longitude: gpsPoint.longitude,
        radiusMeters: Math.max(2, tracker.sample.accuracy ?? 8),
        color: tracker.simulated ? "#a78bfa" : "#22d3ee",
        opacity: 0.2,
        label: `GPS ±${Math.round(tracker.sample.accuracy ?? 0)}m`,
      });
      // v2: explicit 10 m ULTRA target ring so the lock band is visible on the map.
      list.push({
        id: "ultra-ring",
        latitude: gpsPoint.latitude,
        longitude: gpsPoint.longitude,
        radiusMeters: ACCURACY_BANDS.ULTRA,
        color: lock.locked ? "#34d399" : "#22d3ee",
        opacity: lock.locked ? 0.16 : 0.07,
        dashed: true,
        label: "10m ULTRA",
      });
    }
    // Geofences are drawn regardless of the accuracy-ring toggle.
    fences.forEach((fence) => {
      list.push({
        id: `fence:${fence.id}`,
        latitude: fence.latitude,
        longitude: fence.longitude,
        radiusMeters: fence.radiusM,
        color: fence.color,
        opacity: 0.1,
        label: fence.name,
      });
    });
    return list;
  }, [showRings, ipPoint, gpsPoint, tracker.sample, tracker.simulated, lock.locked, fences]);

  const trails = useMemo<MapTrail[]>(() => {
    if (!showTrail || tracker.trail.length < 2) return [];
    return [
      {
        id: "gps-trail",
        coordinates: tracker.trail.map((point) => [point.longitude, point.latitude] as [number, number]),
        color: tracker.simulated ? "#a78bfa" : "#22d3ee",
      },
    ];
  }, [showTrail, tracker.trail, tracker.simulated]);

  const arcs = useMemo<MapArc[]>(() => {
    const list: MapArc[] = [];
    if (myPoint && targetPoint) {
      list.push({
        id: "target-arc",
        from: [myPoint.longitude, myPoint.latitude],
        to: [targetPoint.longitude, targetPoint.latitude],
        color: "#22d3ee",
        opacity: 0.85,
      });
    }
    return list;
  }, [myPoint, targetPoint]);

  /** Reverse-geocodes the IP-estimated position whenever it changes. */
  useEffect(() => {
    const record = displayRecord;
    if (!record || record.latitude == null || record.longitude == null) {
      setIpGeo(null);
      return;
    }
    let cancelled = false;
    setIpGeoLoading(true);
    fetch(`/api/geocode/reverse?lat=${record.latitude}&lng=${record.longitude}&precision=IP-APPROX`, {
      cache: "no-store",
    })
      .then((response) => response.json())
      .then((json: { ok: boolean; data?: { result: GeoHierarchy | null } }) => {
        if (cancelled) return;
        setIpGeo(json.ok ? json.data?.result ?? null : null);
      })
      .catch(() => {
        if (!cancelled) setIpGeo(null);
      })
      .finally(() => {
        if (!cancelled) setIpGeoLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displayRecord?.ip, displayRecord?.latitude, displayRecord?.longitude]);

  /** Reverse-geocodes a point the user clicked on the map. */
  const pickOnMap = useCallback(async (point: GeoPoint) => {
    setMapPick({ point, geo: null, loading: true, error: null });
    try {
      const response = await fetch(
        `/api/geocode/reverse?lat=${point.latitude}&lng=${point.longitude}&precision=MAP-CLICK`,
        { cache: "no-store" },
      );
      const json = (await response.json()) as { ok: boolean; data?: { result: GeoHierarchy | null }; error?: { message: string } };
      if (!json.ok) throw new Error(json.error?.message ?? "역지오코딩 실패");
      setMapPick({ point, geo: json.data?.result ?? null, loading: false, error: null });
    } catch (error) {
      setMapPick({
        point,
        geo: null,
        loading: false,
        error: error instanceof Error ? error.message : "역지오코딩에 실패했습니다.",
      });
    }
  }, []);

  const analyze = useCallback(
    async (value: string) => {
      const ip = value.trim();
      if (!ip) {
        setAnalyzeError("IP 주소를 입력하세요.");
        return;
      }
      setAnalyzing(true);
      setAnalyzeError(null);
      setAnalyzeResult(null);
      try {
        const record = await apiFetch<IpRecord>(
          "/api/ip/analyze",
          { method: "POST", body: JSON.stringify({ ip }) },
          { timeoutMs: 12000 },
        );
        setAnalyzeResult(record);
        if (record.quota) setQuota(record.quota);
        setTargetGeo(record.geo ?? null);
        setMapFocus("target");
        setMarkersVisible(true);
        setHistory((prev) => {
          const entry: HistoryEntry = {
            ip: record.ip,
            risk: record.riskScore,
            countryCode: record.countryCode,
            city: record.city,
            neighborhood: record.geo?.neighborhood ?? null,
            at: new Date().toISOString(),
          };
          return [entry, ...prev.filter((item) => item.ip !== entry.ip)].slice(0, 8);
        });
      } catch (error) {
        setAnalyzeError(error instanceof Error ? error.message : "분석에 실패했습니다.");
      } finally {
        setAnalyzing(false);
        // The header/HUD quota follows every lookup (or its 429 rejection).
        void loadBilling();
      }
    },
    [loadBilling],
  );

  const analyzeForm = useCallback(
    (event: React.FormEvent) => {
      event.preventDefault();
      void analyze(analyzeInput);
    },
    [analyze, analyzeInput],
  );

  const createGroup = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      setBusy(true);
      setCreateError(null);
      try {
        await apiFetch("/api/groups", {
          method: "POST",
          body: JSON.stringify({ name: newGroup.name, description: newGroup.description }),
        });
        setNewGroup({ name: "", description: "" });
        setCreating(false);
        await loadGroups();
      } catch (error) {
        setCreateError(error instanceof Error ? error.message : "그룹을 만들지 못했습니다.");
      } finally {
        setBusy(false);
      }
    },
    [newGroup, loadGroups],
  );

  const joinGroup = useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      setBusy(true);
      setJoinError(null);
      setJoinInfo(null);
      try {
        const data = await apiFetch<{ joined: boolean; groupId: string; groupName?: string; alreadyMember?: boolean }>(
          "/api/groups/join",
          { method: "POST", body: JSON.stringify({ code: joinCode }) },
        );
        setJoinInfo(data.alreadyMember ? "이미 참여 중인 그룹입니다." : `'${data.groupName ?? "그룹"}'에 참여했습니다.`);
        setJoinCode("");
        await loadGroups();
      } catch (error) {
        setJoinError(error instanceof Error ? error.message : "참여에 실패했습니다.");
      } finally {
        setBusy(false);
      }
    },
    [joinCode, loadGroups],
  );

  const exportTelemetry = useCallback(() => {
    const payload = {
      app: "GLOBAL IP TRACKER",
      version: settings?.version ?? "2.0.0",
      exportedAt: new Date().toISOString(),
      user: session?.user?.nickname ?? null,
      plan: activePlan ?? "GUEST",
      ip: {
        primary: displayRecord,
        ipv4: ipData?.ipv4 ?? null,
        ipv6: ipData?.ipv6 ?? null,
        source: ipData?.source ?? null,
        approxRadiusMeters: IP_APPROX_RADIUS_M,
      },
      dualStackProbe: probe,
      gps: {
        status: tracker.status,
        simulated: tracker.simulated,
        smoothing: tracker.smoothing,
        accuracyGrade: grade.grade,
        ultraLock: lock.locked,
        hdop,
        accuracyBands: ACCURACY_BANDS,
        intervalMs: tracker.intervalMs,
        distanceMeters: Math.round(tracker.distanceM),
        fixes: tracker.fixCount,
        lastSample: tracker.sample,
        trailPoints: tracker.trail.length,
        trail: tracker.trail,
      },
      offsetGpsToIpMeters: gpsToIpOffset,
      target: analyzeResult,
      targetLink: targetLink
        ? {
            distanceMeters: Math.round(targetLink.distanceM),
            bearingDegrees: Math.round(targetLink.bearing),
            compass: formatBearing(targetLink.bearing),
          }
        : null,
      batch: batchTargets.length > 0 ? { targets: batchTargets } : null,
      geofences: fences.map((fence) => ({
        id: fence.id,
        name: fence.name,
        latitude: fence.latitude,
        longitude: fence.longitude,
        radiusM: fence.radiusM,
      })),
      notice: "위치 값은 공개 IP 데이터베이스 추정치 또는 브라우저 GPS 결과이며, VPN 실제 IP 강제 추출은 수행하지 않습니다.",
    };
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    downloadJson(`gip-telemetry-${stamp}.json`, payload);
    setExportedAt(new Date().toLocaleTimeString("ko-KR", { hour12: false }));
  }, [settings, session, displayRecord, ipData, probe, tracker, grade.grade, gpsToIpOffset, analyzeResult, targetLink, activePlan, lock.locked, hdop, batchTargets, fences]);

  const exportReportCsv = useCallback(() => {
    const stamp = fileStamp();
    const csv = buildReportCsv({
      generatedAt: new Date().toISOString(),
      plan: activePlan ?? "GUEST",
      user: session?.user?.nickname ?? null,
      ip: displayRecord
        ? {
            address: displayRecord.ip,
            country: displayRecord.country,
            city: displayRecord.city,
            state: displayRecord.geo?.state ?? ipGeo?.state ?? null,
            district: displayRecord.geo?.district ?? ipGeo?.district ?? null,
            neighborhood: displayRecord.geo?.neighborhood ?? ipGeo?.neighborhood ?? null,
            road: displayRecord.geo?.road ?? ipGeo?.road ?? null,
            isp: displayRecord.isp,
            asn: displayRecord.asn,
            risk: displayRecord.riskScore,
            accuracyM: null,
            latitude: displayRecord.latitude,
            longitude: displayRecord.longitude,
          }
        : null,
      gps: tracker.sample
        ? {
            grade: grade.grade,
            accuracyM: tracker.sample.accuracy,
            latitude: tracker.sample.latitude,
            longitude: tracker.sample.longitude,
            fixes: tracker.fixCount,
            distanceM: Math.round(tracker.distanceM),
            simulated: tracker.simulated,
          }
        : null,
      targets: [
        ...(analyzeResult
          ? [
              {
                ip: analyzeResult.ip,
                city: analyzeResult.city,
                country: analyzeResult.country,
                state: analyzeResult.geo?.state ?? null,
                district: analyzeResult.geo?.district ?? null,
                neighborhood: analyzeResult.geo?.neighborhood ?? null,
                road: analyzeResult.geo?.road ?? null,
                isp: analyzeResult.isp,
                asn: analyzeResult.asn,
                risk: analyzeResult.riskScore,
                latitude: analyzeResult.latitude,
                longitude: analyzeResult.longitude,
                distanceFromMeM: targetLink ? Math.round(targetLink.distanceM) : null,
              },
            ]
          : []),
        ...batchTargets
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
            distanceFromMeM: null,
          })),
      ],
      geofenceEvents: [],
    });
    downloadText(`gip-report-${stamp}.csv`, csv);
    setExportedAt(new Date().toLocaleTimeString("ko-KR", { hour12: false }));
  }, [activePlan, session, displayRecord, tracker, grade.grade, analyzeResult, targetLink, batchTargets]);

  const risk = displayRecord?.riskScore ?? 0;
  const maxZoom = settings?.map.countryZoom ?? 5.2;

  const speedKmh = metersPerSecondToKmh(tracker.sample?.speed ?? null);
  const statusTone =
    tracker.status === "live"
      ? "mint"
      : tracker.status === "simulated"
        ? "violet"
        : tracker.status === "error"
          ? "red"
          : "slate";
  const statusLabel =
    tracker.status === "live"
      ? "LIVE GPS"
      : tracker.status === "simulated"
        ? "SIMULATED"
        : tracker.status === "requesting"
          ? "ACQUIRING"
          : tracker.status === "error"
            ? "NO FIX"
            : "IDLE";

  return (
    <>
      {booting && (
        <BootScreen
          onDone={() => {
            try {
              sessionStorage.setItem("gip:booted", "1");
            } catch {
              /* ignore */
            }
            setBooting(false);
          }}
        />
      )}
      <TopBar />

      <main className="mx-auto max-w-[1600px] px-4 py-5 sm:px-6">
        <AnnouncementBanner />
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="kicker">COMMAND DECK · {today}</p>
            <h1 className="mt-1.5 font-mono text-xl tracking-[0.12em] text-slate-100 sm:text-2xl">
              GLOBAL NETWORK OVERVIEW
            </h1>
            <p className="mt-1 text-xs text-slate-500">
              {session?.user?.nickname ? `${session.user.nickname}님, ` : ""}접속 IP와 고정밀 GPS 추적 상태를 확인합니다.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={planDefinition.tone}>{planDefinition.name}</Badge>
            <button
              type="button"
              onClick={() => setZoomRequest({ value: MAP_ZOOM.lockFollowZoom, at: Date.now() })}
              className="rounded-full border border-cyan/40 bg-cyan/10 px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.14em] text-cyan"
              title="현재 지도 중심을 Z19+로 확대"
            >
              Z{zoomLevel.toFixed(1)} · 19+ 확대
            </button>
            <button type="button" onClick={() => void loadIp()} className="btn btn-sm" disabled={loadingIp}>
              {loadingIp ? "SCANNING..." : "IP 재조회"}
            </button>
            <button
              type="button"
              onClick={() => (tracker.status === "live" || tracker.status === "simulated" ? tracker.stop() : tracker.start())}
              className="btn btn-sm btn-primary"
            >
              {tracker.status === "live" || tracker.status === "simulated" ? "추적 정지" : "정밀 추적 시작"}
            </button>
            <Link href="/settings" className="btn btn-sm">
              계정 설정
            </Link>
          </div>
        </div>

        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="panel px-4 py-3">
            <p className="kicker">PUBLIC IP</p>
            <p className="mt-1.5 truncate font-mono text-lg text-slate-100">{displayRecord?.ip ?? "···"}</p>
            <p className="mt-1 font-mono text-[10px] text-slate-500">
              {displayRecord ? `IPV${displayRecord.version} · ${displayRecord.provider} · ${displayRecord.lookupMs}ms` : "scanning"}
            </p>
          </div>
          <div className="panel px-4 py-3">
            <p className="kicker">GEO</p>
            <p className="mt-1.5 truncate text-lg text-slate-100">
              {displayRecord ? `${flagOf(displayRecord.countryCode)} ${displayRecord.country ?? "—"}` : "—"}
            </p>
            <p className="mt-1 truncate text-[10px] text-slate-500">{displayRecord?.city ?? "위치 미확인"}</p>
          </div>
          <div className="panel px-4 py-3">
            <p className="kicker">PROVIDER</p>
            <p className="mt-1.5 truncate text-sm text-slate-100">{displayRecord?.isp ?? "—"}</p>
            <p className="mt-1 font-mono text-[10px] text-slate-500">{displayRecord?.asn ?? "ASN —"}</p>
          </div>
          <div className="panel px-4 py-3">
            <div className="flex items-start justify-between">
              <p className="kicker">THREAT SCORE</p>
              <span className="font-mono text-[9px] uppercase tracking-widest text-slate-600">
                {displayRecord?.detection?.toUpperCase() ?? "—"}
              </span>
            </div>
            <p className={`mt-1 font-mono text-lg ${risk >= 60 ? "text-neonSoft" : risk >= 25 ? "text-amber" : "text-mint"}`}>
              {risk} / 100
            </p>
            <div className="mt-1.5">
              <RiskGauge score={risk} label="IP RISK" />
            </div>
          </div>
        </div>

        <div className="grid gap-4 xl:grid-cols-[330px_minmax(0,1fr)_360px]">
          {/* LEFT — IP intelligence */}
          <div className="order-2 space-y-4 xl:order-1">
            <Panel
              title="ACCESS POINT"
              code="IP"
              corner
              action={
                <button type="button" onClick={() => void loadIp()} className="btn-ghost btn-sm" disabled={loadingIp}>
                  ↻
                </button>
              }
            >
              {loadingIp && !ipData && (
                <div className="grid place-items-center py-8">
                  <Spinner label="GEOIP LOOKUP..." />
                </div>
              )}
              {ipError && <ErrorNote>{ipError}</ErrorNote>}
              {ipData && displayRecord && (
                <div>
                  <div className="mb-2 flex gap-1 rounded-lg border border-line/60 bg-void/40 p-1">
                    {(
                      [
                        ["ipv4", "IPv4", ipData.ipv4],
                        ["ipv6", "IPv6", ipData.ipv6],
                      ] as const
                    ).map(([key, label, record]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setFamily(key)}
                        disabled={!record}
                        className={`flex-1 rounded-md px-2 py-1.5 font-mono text-[10px] tracking-wider transition ${
                          family === key
                            ? "bg-neon/15 text-neonSoft"
                            : record
                              ? "text-slate-400 hover:bg-white/5"
                              : "cursor-not-allowed text-slate-700"
                        }`}
                      >
                        {label} {record?.success ? "●" : "○"}
                      </button>
                    ))}
                  </div>

                  <div className="mb-3 rounded-lg border border-line/50 bg-void/40 px-2.5 py-2 font-mono text-[10px]">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">DUAL-STACK PROBE</span>
                      <button
                        type="button"
                        onClick={() => void runProbe()}
                        disabled={probing}
                        className="rounded border border-line px-1.5 py-0.5 text-[9px] tracking-widest text-slate-400 hover:text-slate-100"
                      >
                        {probing ? "···" : "PROBE"}
                      </button>
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-2">
                      <span className="text-slate-500">api4.ipify</span>
                      <span className="truncate text-slate-200">
                        {probe ? (probe.v4.ok ? `${probe.v4.ip} · ${probe.v4.ms}ms` : `FAIL · ${probe.v4.error}`) : "—"}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-2">
                      <span className="text-slate-500">api64.ipify</span>
                      <span className="truncate text-slate-200">
                        {probe ? (probe.v6.ok ? `${probe.v6.ip} · ${probe.v6.ms}ms` : `FAIL · ${probe.v6.error}`) : "—"}
                      </span>
                    </div>
                  </div>

                  {family === "ipv6" && !ipData.ipv6 && (
                    <div className="mb-3 rounded-lg border border-amber/30 bg-amber/5 px-3 py-2 text-[11px] text-amber">
                      이 네트워크에서는 IPv6 주소를 확인하지 못했습니다. IPv4 결과로 폴백합니다.
                    </div>
                  )}

                  <IpFacts record={displayRecord} />

                  {(ipGeo || ipGeoLoading) && (
                    <div className="mt-2">
                      <GeoHierarchyCard
                        geo={ipGeo}
                        loading={ipGeoLoading}
                        compact
                        precisionNote="IP 데이터베이스 추정 좌표를 역지오코딩한 결과입니다 (약 5–15km 오차)."
                      />
                    </div>
                  )}

                  <div className="mt-3 rounded-lg border border-line/50 bg-void/40 px-3 py-2">
                    <p className="text-[10px] leading-relaxed text-slate-500">{ipData.note}</p>
                    <p className="mt-1 font-mono text-[9px] uppercase tracking-widest text-slate-600">
                      DUAL STACK · {ipData.dualStack ? "ACTIVE" : "PARTIAL"} · {ipData.source}
                    </p>
                  </div>
                </div>
              )}
            </Panel>

            <Panel title="TARGET ANALYSIS" code="SCAN">
              <form onSubmit={analyzeForm} className="space-y-3">
                <div>
                  <label className="label" htmlFor="analyze-ip">
                    IP ADDRESS (IPv4 / IPv6)
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="analyze-ip"
                      value={analyzeInput}
                      onChange={(event) => setAnalyzeInput(event.target.value)}
                      placeholder="8.8.8.8"
                      className="input"
                    />
                    <button type="submit" disabled={analyzing || analyzeInput.trim().length < 3} className="btn-primary btn-sm px-3">
                      {analyzing ? "···" : "분석"}
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {["8.8.8.8", "1.1.1.1", "210.220.163.82", "2606:4700::1111"].map((sample) => (
                    <button
                      key={sample}
                      type="button"
                      onClick={() => setAnalyzeInput(sample)}
                      className="chip hover:border-neon/50 hover:text-neonSoft"
                    >
                      {sample}
                    </button>
                  ))}
                </div>
              </form>

              {history.length > 0 && (
                <div className="mt-3 border-t border-line/50 pt-3">
                  <p className="kicker">RECENT LOOKUPS</p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {history.map((entry) => (
                      <button
                        key={entry.ip}
                        type="button"
                        onClick={() => {
                          setAnalyzeInput(entry.ip);
                          void analyze(entry.ip);
                        }}
                        className="chip hover:border-white/40"
                        style={{ borderColor: `${riskColor(entry.risk)}55`, color: riskColor(entry.risk) }}
                        title={`${[entry.city, entry.neighborhood].filter(Boolean).join(" · ") || "—"} · risk ${entry.risk} · ${new Date(entry.at).toLocaleTimeString("ko-KR", { hour12: false })}`}
                      >
                        {entry.ip} · {entry.risk}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {analyzeError && (
                <div className="mt-3">
                  <ErrorNote>{analyzeError}</ErrorNote>
                </div>
              )}

              {analyzeResult && (
                <div className="mt-4 animate-fade-up rounded-xl border border-cyan/25 bg-cyan/[0.04] p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-cyan/70">RESULT</span>
                    <Badge tone={riskTone(analyzeResult.riskScore)}>RISK {analyzeResult.riskScore}</Badge>
                  </div>
                  <IpFacts record={analyzeResult} />
                  {(targetGeo || analyzeResult.geo) && (
                    <div className="mt-2">
                      <GeoHierarchyCard
                        geo={targetGeo ?? analyzeResult.geo ?? null}
                        compact
                        precisionNote="타겟 IP의 ISP 노드 추정 위치 기준 행정구역입니다."
                      />
                    </div>
                  )}
                  <div className="mt-3">
                    <RiskGauge score={analyzeResult.riskScore} label="TARGET RISK" />
                  </div>
                  {targetLink && (
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <Metric label="GEODESIC" value={formatDistance(targetLink.distanceM)} hint="내 위치 ↔ 타겟" />
                      <Metric label="BEARING" value={formatBearing(targetLink.bearing)} hint="대권 방위각" />
                    </div>
                  )}
                  <p className="mt-2 text-[10px] leading-relaxed text-slate-600">{analyzeResult.privacyNotice}</p>
                </div>
              )}
            </Panel>
          </div>

          {/* CENTER — map */}
          <div className="order-1 xl:order-2">
            <div className="panel overflow-hidden">
              <div className="panel-head">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[9px] tracking-[0.2em] text-neon/80">GEO</span>
                  <h2 className="font-mono text-[11px] uppercase tracking-[0.2em] text-slate-300">GLOBAL MAP</h2>
                </div>
                <div className="flex items-center gap-2">
                  <span className="hidden items-center gap-1.5 font-mono text-[9px] uppercase tracking-wider text-slate-500 sm:flex">
                    <span className="h-2 w-2 rounded-full bg-neon shadow-[0_0_8px_#ef4444]" /> IP
                    <span className="ml-2 h-2 w-2 rounded-full bg-cyan shadow-[0_0_8px_#22d3ee]" /> GPS
                    <span className="ml-2 h-2 w-2 rounded-full bg-amber shadow-[0_0_8px_#f59e0b]" /> TARGET
                  </span>
                  <Badge tone={tracker.status === "live" ? "mint" : tracker.status === "simulated" ? "violet" : "slate"}>
                    {statusLabel}
                  </Badge>
                </div>
              </div>

              <div className="relative">
                <GlobalMap
                  className="h-[440px] w-full sm:h-[520px] xl:h-[calc(100vh-320px)] xl:min-h-[520px]"
                  center={zoneCenter}
                  zoom={gpsPoint ? 15 : maxZoom}
                  markers={[...markers, ...playbackMarkers]}
                  rings={rings}
                  arcs={arcs}
                  trails={trails}
                  showScanline
                  maxZoom={MAP_ZOOM.maxZoom}
                  nativeMaxZoom={MAP_ZOOM.nativeMaxZoom}
                  zoomPresets={MAP_ZOOM.presets}
                  zoomRequest={zoomRequest}
                  onZoomChange={setZoomLevel}
                  autoFollowLock={autoFollowZoom}
                  lockActive={Boolean(tracker.locked && gpsPoint)}
                  lockPoint={gpsPoint ? [gpsPoint.longitude, gpsPoint.latitude] : null}
                  lockZoom={MAP_ZOOM.lockFollowZoom}
                  onMapPick={(point) => void pickOnMap(point)}
                />

                {/* v3.1.0 — daily IP quota HUD (FREE 10 · 프리미엄 30) */}
                <div className="pointer-events-none absolute right-3 top-3 z-20 w-[200px]">
                  <QuotaMeter variant="hud" value={quota ?? billing?.quota ?? null} />
                </div>

                {/* Precision telemetry HUD */}
                <div className="pointer-events-none absolute bottom-3 left-3 right-3 z-20 flex flex-col gap-2 sm:left-3 sm:right-auto sm:max-w-[290px]">
                  {tracker.simulated && (
                    <div className="pointer-events-auto w-fit rounded-full border border-violet/60 bg-violet/20 px-3 py-1 font-mono text-[9px] uppercase tracking-[0.2em] text-violet">
                      [SIMULATED] demo gps · 실제 위치 아님
                    </div>
                  )}
                  {lock.locked && (
                    <div className="pointer-events-auto flex w-fit items-center gap-2 rounded-full border border-mint/60 bg-mint/15 px-3 py-1 font-mono text-[9px] uppercase tracking-[0.2em] text-mint shadow-[0_0_18px_rgba(52,211,153,.35)]">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-mint" />
                      ◉ {lock.label} · ≤{ACCURACY_BANDS.ULTRA}m
                    </div>
                  )}
                  <div className="pointer-events-auto rounded-xl border border-line/80 bg-void/85 p-2.5 backdrop-blur">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[9px] uppercase tracking-[0.22em] text-slate-500">PRECISION HUD</span>
                      <Badge tone={statusTone}>{grade.grade}</Badge>
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-1.5">
                      <Metric
                        label="SPEED"
                        value={speedKmh != null ? `${speedKmh.toFixed(1)}` : "—"}
                        hint="km/h"
                        tone={speedKmh != null ? "text-cyan" : "text-slate-500"}
                      />
                      <Metric
                        label="HEADING"
                        value={tracker.sample?.heading != null ? `${Math.round(tracker.sample.heading)}°` : "—"}
                        hint={tracker.sample?.heading != null ? "진행 방향" : "no course"}
                      />
                      <Metric
                        label="ALTITUDE"
                        value={tracker.sample?.altitude != null ? `${Math.round(tracker.sample.altitude)}` : "—"}
                        hint="m"
                      />
                      <Metric
                        label="ACCURACY"
                        value={tracker.sample?.accuracy != null ? `±${Math.round(tracker.sample.accuracy)}` : grade.label}
                        hint="m"
                        tone={grade.tone === "mint" ? "text-mint" : grade.tone === "red" ? "text-neonSoft" : "text-slate-100"}
                      />
                      <Metric label="TRAIL" value={formatDistance(tracker.distanceM)} hint="누적 이동" />
                      <Metric
                        label="INTERVAL"
                        value={tracker.intervalMs != null ? `${(tracker.intervalMs / 1000).toFixed(1)}s` : "—"}
                        hint={`fix ${tracker.fixCount}`}
                      />
                      <Metric
                        label="HDOP"
                        value={hdop != null ? `${hdop}` : "—"}
                        hint="geometry 추정"
                      />
                      <Metric
                        label="SIGNAL"
                        value={signal.label}
                        hint={`${signal.bars}/5 bars`}
                        tone={signal.tone === "mint" ? "text-mint" : signal.tone === "red" ? "text-neonSoft" : "text-slate-100"}
                      />
                      <Metric
                        label="WINDOW"
                        value={`${tracker.windowSize}/10`}
                        hint="가중 평균 샘플"
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/60 px-3 py-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button type="button" onClick={tracker.toggleSmoothing} className={`chip ${tracker.smoothing ? "border-mint/50 text-mint" : ""}`}>
                    {tracker.smoothing ? "SMOOTHING ON" : "SMOOTHING OFF"}
                  </button>
                  <button type="button" onClick={() => setShowRings((value) => !value)} className={`chip ${showRings ? "border-cyan/50 text-cyan" : ""}`}>
                    {showRings ? "RINGS ON" : "RINGS OFF"}
                  </button>
                  <button type="button" onClick={() => setShowTrail((value) => !value)} className={`chip ${showTrail ? "border-cyan/50 text-cyan" : ""}`}>
                    {showTrail ? "TRAIL ON" : "TRAIL OFF"}
                  </button>
                  {targetPoint && (
                    <button type="button" onClick={() => setMapFocus(mapFocus === "target" ? "self" : "target")} className="chip hover:border-amber/60">
                      {mapFocus === "target" ? "내 위치로" : "타겟으로"}
                    </button>
                  )}
                  <button type="button" onClick={() => setMarkersVisible((value) => !value)} className="chip hover:border-neon/60">
                    {markersVisible ? "마커 초기화" : "마커 다시 표시"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setAutoFollowZoom((value) => !value)}
                    className={`chip ${autoFollowZoom ? "border-mint/50 text-mint" : ""}`}
                    title="10m ULTRA 락 시 지도를 Z19+로 자동 추적"
                  >
                    {autoFollowZoom ? "AUTO Z19+ ON" : "AUTO Z19+ OFF"}
                  </button>
                </div>
                <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-slate-600">
                  MAPLIBRE GL · OSM · NOMINATIM · {zoneCenter ? `${zoneCenter[1].toFixed(3)}, ${zoneCenter[0].toFixed(3)}` : "NO FIX"}
                </p>
              </div>
            </div>

            {tracker.error && (
              <div className="mt-3 rounded-xl border border-amber/30 bg-amber/5 px-3 py-2.5 text-[11px] leading-relaxed text-amber">
                {tracker.error}
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" onClick={tracker.start} className="btn btn-sm">
                    GPS 다시 시도
                  </button>
                  <button type="button" onClick={tracker.startSimulation} className="btn btn-sm btn-primary">
                    데모 GPS 시작
                  </button>
                </div>
              </div>
            )}

            {tracker.insecureContext && !tracker.error && (
              <div className="mt-3 rounded-xl border border-amber/30 bg-amber/5 px-3 py-2 text-[11px] leading-relaxed text-amber">
                현재 페이지는 보안 컨텍스트가 아니어서 브라우저가 GPS를 차단합니다. HTTPS 배포 또는 localhost로 접속하면 실제 GPS가 동작합니다.
              </div>
            )}

            {gpsPoint && (
              <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-cyan/25 bg-cyan/[0.04] px-3 py-2.5">
                <Badge tone={tracker.simulated ? "violet" : "cyan"}>{tracker.simulated ? "SIMULATED FIX" : "GPS FIX"}</Badge>
                <span className="font-mono text-[11px] text-slate-300">
                  {gpsPoint.latitude.toFixed(5)}, {gpsPoint.longitude.toFixed(5)}
                </span>
                <span className="font-mono text-[10px] text-slate-500">±{Math.round(tracker.sample?.accuracy ?? 0)}m</span>
                {gpsToIpOffset != null && (
                  <span className="font-mono text-[10px] text-slate-500">
                    IP 대비 오차 {formatDistance(gpsToIpOffset)}
                  </span>
                )}
                <span className="ml-auto text-[10px] text-slate-500">
                  {tracker.simulated ? "데모 궤적입니다 — 실제 위치가 아닙니다." : "정확도 원과 이동 경로가 지도에 표시됩니다."}
                </span>
              </div>
            )}

            {mapPick && (
              <div className="mt-3 rounded-xl border border-cyan/25 bg-cyan/[0.04] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="kicker text-cyan/80">지도 지정 지점 · 시/도 · 구 · 동</p>
                  <button type="button" onClick={() => setMapPick(null)} className="text-[10px] text-slate-500 hover:text-slate-200">
                    닫기 ✕
                  </button>
                </div>
                <p className="mt-1 font-mono text-[10px] text-slate-400">
                  {mapPick.point.latitude.toFixed(5)}, {mapPick.point.longitude.toFixed(5)}
                </p>
                <div className="mt-2">
                  <GeoHierarchyCard
                    geo={mapPick.geo}
                    loading={mapPick.loading}
                    error={mapPick.error}
                    precisionNote="지도에서 직접 지정한 좌표를 역지오코딩했습니다. 지도를 클릭하면 다른 지점도 확인할 수 있습니다."
                    onRefresh={() => void pickOnMap(mapPick.point)}
                  />
                </div>
              </div>
            )}
          </div>

          {/* RIGHT — tracking + groups */}
          <div className="order-3 space-y-4">
            <Panel
              title="PRECISION TRACKING"
              code="GPS"
              action={<Badge tone={statusTone}>{statusLabel}</Badge>}
            >
              <div className="space-y-2">
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => (tracker.status === "live" ? tracker.stop() : tracker.start())}
                    className="btn btn-sm flex-1"
                  >
                    {tracker.status === "live" ? "■ 정지" : "▶ 정밀 추적"}
                  </button>
                  <button
                    type="button"
                    onClick={() => (tracker.status === "simulated" ? tracker.stop() : tracker.startSimulation())}
                    className="btn btn-sm flex-1"
                  >
                    {tracker.status === "simulated" ? "■ 데모 정지" : "DEMO GPS"}
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  <Metric label="GRADE" value={grade.grade} hint={grade.label} />
                  <Metric label="INTERVAL" value={tracker.intervalMs != null ? `${(tracker.intervalMs / 1000).toFixed(1)}s` : "—"} hint="갱신 주기" />
                  <Metric label="DISTANCE" value={formatDistance(tracker.distanceM)} hint={`${tracker.trail.length} pts`} />
                  <Metric label="SMOOTHING" value={tracker.smoothing ? "EMA" : "RAW"} hint="지터 보정" />
                </div>

                <p className="text-[10px] leading-relaxed text-slate-600">
                  {grade.hint} · watchPosition(highAccuracy, maximumAge 0, timeout 10s)
                </p>

                <div className="flex flex-wrap gap-1.5">
                  <button type="button" onClick={tracker.clearTrail} className="chip hover:border-cyan/60">
                    경로 초기화
                  </button>
                  <button type="button" onClick={exportTelemetry} className="chip hover:border-mint/60">
                    텔레메트리 JSON
                  </button>
                  <button type="button" onClick={tracker.toggleSmoothing} className="chip hover:border-white/40">
                    스무딩 {tracker.smoothing ? "끄기" : "켜기"}
                  </button>
                </div>
                {exportedAt && (
                  <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-mint/80">
                    EXPORTED {exportedAt}
                  </p>
                )}
                <p className="text-[10px] leading-relaxed text-slate-600">
                  민감정보 안내: GPS 좌표는 브라우저에서만 계산·표시되며 그룹 위치 공유는 사용자가 시작할 때만 전송됩니다.
                </p>
              </div>
            </Panel>

            <Panel
              title="MY GROUPS"
              code="GRP"
              action={
                <button type="button" onClick={() => setCreating((open) => !open)} className="btn-ghost btn-sm">
                  {creating ? "닫기" : "+ 새 그룹"}
                </button>
              }
            >
              {creating && (
                <form onSubmit={createGroup} className="mb-4 space-y-2.5 rounded-xl border border-line/70 bg-void/40 p-3">
                  <input
                    value={newGroup.name}
                    onChange={(event) => setNewGroup((prev) => ({ ...prev, name: event.target.value }))}
                    placeholder="그룹 이름 (2–40자)"
                    className="input"
                    minLength={2}
                    maxLength={40}
                    required
                  />
                  <input
                    value={newGroup.description}
                    onChange={(event) => setNewGroup((prev) => ({ ...prev, description: event.target.value }))}
                    placeholder="설명 (선택)"
                    className="input"
                    maxLength={160}
                  />
                  {createError && <ErrorNote>{createError}</ErrorNote>}
                  <button type="submit" disabled={busy} className="btn-primary w-full py-2 text-xs">
                    {busy ? "CREATING..." : "그룹 생성"}
                  </button>
                </form>
              )}

              {groupsLoading ? (
                <div className="py-6 text-center">
                  <Spinner label="LOADING GROUPS..." />
                </div>
              ) : groups.length === 0 ? (
                <EmptyState title="참여 중인 그룹이 없습니다" hint="새 그룹을 만들거나 초대 코드로 참여하세요." />
              ) : (
                <ul className="space-y-2">
                  {groups.map((group) => (
                    <li key={group.id}>
                      <Link
                        href={`/groups/${group.id}`}
                        className="group flex items-center justify-between gap-3 rounded-xl border border-line/60 bg-void/40 px-3 py-2.5 transition hover:border-neon/40 hover:bg-neon/[0.06]"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm text-slate-200 group-hover:text-white">{group.name}</p>
                          <p className="mt-0.5 font-mono text-[9px] uppercase tracking-wider text-slate-500">
                            {group.memberCount} MEMBERS · {group.myRole}
                          </p>
                        </div>
                        <span className="font-mono text-[10px] text-slate-600 group-hover:text-neonSoft">→</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}

              <form onSubmit={joinGroup} className="mt-4 space-y-2 border-t border-line/50 pt-4">
                <label className="label" htmlFor="join-code">
                  JOIN BY INVITE CODE
                </label>
                <div className="flex gap-2">
                  <input
                    id="join-code"
                    value={joinCode}
                    onChange={(event) => setJoinCode(event.target.value.toUpperCase())}
                    placeholder="GIP-XXXX-XXXX"
                    className="input font-mono tracking-widest"
                  />
                  <button type="submit" disabled={busy || joinCode.trim().length < 8} className="btn btn-sm">
                    참여
                  </button>
                </div>
                {joinError && <ErrorNote>{joinError}</ErrorNote>}
                {joinInfo && <p className="text-[11px] text-mint">{joinInfo}</p>}
              </form>
            </Panel>

            <Panel title="TELEMETRY" code="SYS">
              <div className="space-y-2 font-mono text-[11px]">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">PROVIDER</span>
                  <span className="text-slate-200">{displayRecord?.provider ?? "—"}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">LOOKUP</span>
                  <span className="text-slate-200">{displayRecord ? `${displayRecord.lookupMs} ms` : "—"}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">IPV4 PROBE</span>
                  <span className="text-slate-200">{probe?.v4.ok ? `${probe.v4.ms} ms` : "—"}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">IPV6 PROBE</span>
                  <span className="text-slate-200">{probe?.v6.ok ? `${probe.v6.ms} ms` : "—"}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">GROUPS</span>
                  <span className="text-slate-200">{formatNumber(groups.length)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">GPS FIXES</span>
                  <span className="text-slate-200">{tracker.fixCount}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">SHARING RANGE</span>
                  <span className="text-slate-200">
                    {settings ? `${settings.location.minIntervalSec}–${settings.location.maxIntervalSec}s` : "5–15s"}
                  </span>
                </div>
              </div>
              <div className="mt-3 border-t border-line/50 pt-3">
                <p className="text-[10px] leading-relaxed text-slate-600">
                  위치는 공개 IP 데이터베이스 기반 추정치입니다. VPN 사용 시 실제 위치와 다를 수 있으며, 서비스는
                  실제 IP를 강제로 추출하지 않습니다.
                </p>
              </div>
            </Panel>

            {ipData && (
              <Panel
                title="RAW PAYLOAD"
                code="JSON"
                action={<CopyButton value={JSON.stringify(ipData, null, 2)} label="JSON 복사" className="btn-ghost btn-sm" />}
              >
                <pre className="max-h-52 overflow-auto rounded-lg border border-line/50 bg-void/60 p-3 font-mono text-[10px] leading-relaxed text-slate-400">
{JSON.stringify(
  {
    primary: displayRecord
      ? {
          ip: displayRecord.ip,
          country: displayRecord.country,
          city: displayRecord.city,
          isp: displayRecord.isp,
          asn: displayRecord.asn,
          vpn: displayRecord.vpn,
          proxy: displayRecord.proxy,
        }
      : null,
    source: ipData.source,
    dualStack: ipData.dualStack,
    probe: probe ? { v4: probe.v4, v6: probe.v6 } : null,
    gps: tracker.sample
      ? {
          grade: grade.grade,
          simulated: tracker.simulated,
          accuracy: tracker.sample.accuracy,
          distanceM: Math.round(tracker.distanceM),
        }
      : null,
  },
  null,
  2,
)}
                </pre>
              </Panel>
            )}
          </div>
        </div>

        {/* ---------------------------------------------------------------- */}
        {/* v2 OPERATIONS DECK: billing · batch · geofence · waypoints        */}
        {/* ---------------------------------------------------------------- */}
        <section className="mt-5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1 rounded-xl border border-line/70 bg-deck/60 p-1">
              {(
                [
                  { key: "billing", label: "PLAN · 크레딧", code: "01" },
                  { key: "batch", label: "배치 분석", code: "02" },
                  { key: "geofence", label: "지오펜스 · 웨이포인트", code: "03" },
                  { key: "trajectory", label: "궤적 재생 · 네트워크", code: "04" },
                ] as const
              ).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setOpsTab(item.key)}
                  className={`rounded-lg px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.14em] transition ${
                    opsTab === item.key ? "bg-neon/15 text-neonSoft" : "text-slate-500 hover:bg-white/5 hover:text-slate-200"
                  }`}
                >
                  <span className="mr-1.5 text-[8px] opacity-60">{item.code}</span>
                  {item.label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2 font-mono text-[9px] uppercase tracking-[0.14em] text-slate-600">
              <span>ULTRA ≤10m ENGINE</span>
              <span className="text-slate-700">|</span>
              <span>{planDefinition.name} · BATCH {batchLimit}</span>
              <Link href="/pricing" className="text-slate-400 hover:text-slate-100">
                요금제 →
              </Link>
            </div>
          </div>

          {opsTab === "billing" && (
            <div className="mx-auto max-w-3xl">
              <BillingCenter onPlanChange={() => void loadBilling()} />
            </div>
          )}

          {opsTab === "batch" && (
            <BatchPanel myPoint={myPoint} plan={activePlan} batchLimit={batchLimit} onPins={handleBatchPins} />
          )}

          {opsTab === "trajectory" && (
            <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
              <TrajectoryPanel
                track={tracker.track}
                simulated={tracker.simulated}
                plan={activePlan}
                waypoints={[]}
                onPlayback={setPlaybackPoint}
                onFlyTo={flyToPoint}
              />
              <div className="space-y-4">
                <NetworkIntelPanel ip={analyzeResult?.ip ?? displayRecord?.ip ?? null} />
                {analyzeResult?.geo && (
                  <GeoHierarchyCard
                    geo={analyzeResult.geo}
                    precisionNote="IP 추정 위치(약 5–15km)의 행정구역입니다. 기기 GPS 위치가 아닙니다."
                  />
                )}
              </div>
            </div>
          )}

          {opsTab === "geofence" && (
            <div className="grid gap-4 lg:grid-cols-2">
              <GeofencePanel
                point={gpsPoint}
                accuracy={tracker.sample?.accuracy ?? null}
                simulated={tracker.simulated}
                targetPoint={targetPoint}
                plan={activePlan}
                geofenceLimit={billing?.geofenceLimit ?? planDefinition.geofenceLimit}
                onFences={handleFences}
              />
              <WaypointsPanel
                point={gpsPoint}
                accuracy={tracker.sample?.accuracy ?? null}
                simulated={tracker.simulated}
                targetPoint={targetPoint}
                targetLabel={analyzeResult?.ip ?? null}
                plan={activePlan}
                waypointLimit={billing?.waypointLimit ?? planDefinition.waypointLimit}
                onFly={flyToPoint}
              />
            </div>
          )}

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line/60 bg-deck/40 px-3 py-2">
            <p className="text-[10px] leading-relaxed text-slate-500">
              고지: IP 위치는 ISP/도시 수준(~15km) 추정이며, 기기 GPS 오차는 단말·수신 환경에 따라 달라집니다.
              DEMO GPS는 10m 이내 초정밀 시뮬레이션입니다.
            </p>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" onClick={exportTelemetry} className="chip hover:border-mint/60">
                TELEMETRY JSON
              </button>
              <button
                type="button"
                onClick={exportReportCsv}
                disabled={!canExport(activePlan, "csv")}
                className={`chip ${canExport(activePlan, "csv") ? "hover:border-mint/60" : "opacity-50"}`}
                title={canExport(activePlan, "csv") ? "전체 분석 리포트" : "CSV 리포트는 PRO / PREMIUM+ 전용입니다"}
              >
                REPORT CSV{canExport(activePlan, "csv") ? "" : " · PRO+"}
              </button>
            </div>
          </div>
        </section>
      </main>
    </>
  );
}
