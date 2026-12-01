"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Map as MapLibreMap, Marker as MapLibreMarker, StyleSpecification } from "maplibre-gl";
import { apiFetch } from "@/lib/client";
import { circlePolygon, geodesicArc } from "@/lib/geo";

export interface MapMarker {
  id: string;
  longitude: number;
  latitude: number;
  color: string;
  label: string;
  kind?: "self-ip" | "self-gps" | "member" | "target" | "search";
  popupHtml?: string;
  accuracy?: number | null;
  isSelfMarker?: boolean;
}
/** Accuracy ring drawn as a real geodesic circle (metres, not pixels). */
export interface MapRing {
  id: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  color: string;
  opacity?: number;
  label?: string;
  dashed?: boolean;
}

/** Great-circle path between two points (flight-path style curve). */
export interface MapArc {
  id: string;
  from: [number, number];
  to: [number, number];
  color: string;
  opacity?: number;
}

/** Breadcrumb trail of recent fixes. */
export interface MapTrail {
  id: string;
  coordinates: [number, number][];
  color: string;
}

interface GeocodeResult {
  id: number;
  label: string;
  latitude: number;
  longitude: number;
  type: string;
  country: string | null;
  city: string | null;
}

const TILE_SOURCES: Record<string, { tiles: string[]; attribution: string; background: string }> = {
  dark: {
    tiles: [
      process.env.NEXT_PUBLIC_TILE_DARK ??
        "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png",
    ],
    attribution: process.env.NEXT_PUBLIC_TILE_ATTRIBUTION ?? "© OpenStreetMap contributors © CARTO",
    background: "#06090f",
  },
  light: {
    tiles: [
      process.env.NEXT_PUBLIC_TILE_LIGHT ??
        "https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png",
    ],
    attribution: process.env.NEXT_PUBLIC_TILE_ATTRIBUTION ?? "© OpenStreetMap contributors © CARTO",
    background: "#e5e7eb",
  },
  satellite: {
    tiles: [
      process.env.NEXT_PUBLIC_TILE_SATELLITE ??
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    ],
    attribution: "Imagery © Esri, Maxar, Earthstar Geographics",
    background: "#000",
  },
};

const STYLE_LABELS: Record<string, string> = {
  dark: "DARK",
  light: "LIGHT",
  satellite: "SAT",
};

const RING_SOURCE = "gip-rings";
const ARC_SOURCE = "gip-arcs";
const TRAIL_SOURCE = "gip-trails";

/** Absolute camera limit — allows the "19+" (zoom level 19 and beyond) view. */
export const MAP_MAX_ZOOM = 22;
/** Public raster basemaps stop at 19; beyond that MapLibre overzooms the tiles. */
export const NATIVE_TILE_MAX_ZOOM = 19;
export const ZOOM_PRESETS = [15, 18, 19.4, 20, 21, 22] as const;
/** Zoom auto-follow uses when the ULTRA 10 m lock engages. */
export const LOCK_FOLLOW_ZOOM = 19.4;

export function buildStyle(key: string): StyleSpecification {
  const source = TILE_SOURCES[key] ?? TILE_SOURCES.dark;
  return {
    version: 8,
    sources: {
      base: {
        type: "raster",
        tiles: source.tiles,
        tileSize: 256,
        attribution: source.attribution,
        maxzoom: 19,
      },
    },
    layers: [
      { id: "background", type: "background", paint: { "background-color": source.background } },
      { id: "base", type: "raster", source: "base", paint: { "raster-opacity": 0.95 } },
    ],
  };
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function markerElement(marker: MapMarker): HTMLElement {
  const element = document.createElement("div");
  element.className = `gip-marker ${marker.isSelfMarker ? "gip-marker--self" : ""}`;
  element.style.color = marker.color;
  element.setAttribute("role", "button");
  element.setAttribute("aria-label", marker.label);

  const ring = document.createElement("span");
  ring.className = "gip-marker__ring";
  const core = document.createElement("span");
  core.className = "gip-marker__core";
  const label = document.createElement("span");
  label.className = "gip-marker__label";
  label.textContent = marker.label;

  element.append(ring, core, label);
  return element;
}

function ringsFeatureCollection(rings: MapRing[]) {
  return {
    type: "FeatureCollection" as const,
    features: rings.map((ring) => ({
      type: "Feature" as const,
      properties: { id: ring.id, color: ring.color, opacity: ring.opacity ?? 0.12 },
      geometry: {
        type: "Polygon" as const,
        coordinates: [circlePolygon({ latitude: ring.latitude, longitude: ring.longitude }, ring.radiusMeters)],
      },
    })),
  };
}

function arcsFeatureCollection(arcs: MapArc[]) {
  return {
    type: "FeatureCollection" as const,
    features: arcs.map((arc) => ({
      type: "Feature" as const,
      properties: { id: arc.id, color: arc.color, opacity: arc.opacity ?? 0.85 },
      geometry: {
        type: "LineString" as const,
        coordinates: geodesicArc(
          { latitude: arc.from[1], longitude: arc.from[0] },
          { latitude: arc.to[1], longitude: arc.to[0] },
        ),
      },
    })),
  };
}

function trailsFeatureCollection(trails: MapTrail[]) {
  return {
    type: "FeatureCollection" as const,
    features: trails
      .filter((trail) => trail.coordinates.length >= 2)
      .map((trail) => ({
        type: "Feature" as const,
        properties: { id: trail.id, color: trail.color },
        geometry: { type: "LineString" as const, coordinates: trail.coordinates },
      })),
  };
}

export default function GlobalMap({
  center = null,
  zoom = 3.2,
  markers = [],
  rings = [],
  arcs = [],
  trails = [],
  className = "",
  showSearch = true,
  showStyleSwitch = true,
  showFullscreen = true,
  fitMarkers = false,
  flyOnCenterChange = true,
  showScanline = false,
  onMapReady,
  onMapPick,
  maxZoom = MAP_MAX_ZOOM,
  nativeMaxZoom = NATIVE_TILE_MAX_ZOOM,
  zoomPresets = ZOOM_PRESETS,
  zoomRequest = null,
  onZoomChange,
  autoFollowLock = false,
  lockActive = false,
  lockPoint = null,
  lockZoom = LOCK_FOLLOW_ZOOM,
}: {
  center?: [number, number] | null;
  zoom?: number;
  markers?: MapMarker[];
  rings?: MapRing[];
  arcs?: MapArc[];
  trails?: MapTrail[];
  className?: string;
  showSearch?: boolean;
  showStyleSwitch?: boolean;
  showFullscreen?: boolean;
  fitMarkers?: boolean;
  flyOnCenterChange?: boolean;
  showScanline?: boolean;
  onMapReady?: () => void;
  /** Fires when the user clicks the map — used for reverse geocoding. */
  onMapPick?: (point: { latitude: number; longitude: number }) => void;
  /** Camera ceiling. Defaults to 22 so zoom level 19 and beyond work. */
  maxZoom?: number;
  /** Native basemap detail (beyond this MapLibre overzooms the raster). */
  nativeMaxZoom?: number;
  zoomPresets?: readonly number[];
  /** One-shot command from a parent ("Z19+", "Z20", ...). */
  zoomRequest?: { value: number; at: number } | null;
  onZoomChange?: (zoom: number) => void;
  /** Follow a locked 10 m fix at lockZoom. */
  autoFollowLock?: boolean;
  lockActive?: boolean;
  lockPoint?: [number, number] | null;
  lockZoom?: number;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markersRef = useRef<Map<string, { marker: MapLibreMarker; element: HTMLElement; data: MapMarker }>>(
    new Map(),
  );
  const popupRef = useRef<{ remove: () => void } | null>(null);
  const hasFlownRef = useRef(false);
  const [ready, setReady] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [retryToken, setRetryToken] = useState(0);
  const [styleKey, setStyleKey] = useState("dark");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<GeocodeResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);
  const [zoomLevel, setZoomLevel] = useState(zoom);
  const onMapPickRef = useRef(onMapPick);
  onMapPickRef.current = onMapPick;

  const ringsRef = useRef(rings);
  const arcsRef = useRef(arcs);
  const trailsRef = useRef(trails);
  ringsRef.current = rings;
  arcsRef.current = arcs;
  trailsRef.current = trails;

  const applyOverlays = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    try {
      const ringSource = map.getSource(RING_SOURCE) as { setData?: (data: unknown) => void } | undefined;
      ringSource?.setData?.(ringsFeatureCollection(ringsRef.current));
      const arcSource = map.getSource(ARC_SOURCE) as { setData?: (data: unknown) => void } | undefined;
      arcSource?.setData?.(arcsFeatureCollection(arcsRef.current));
      const trailSource = map.getSource(TRAIL_SOURCE) as { setData?: (data: unknown) => void } | undefined;
      trailSource?.setData?.(trailsFeatureCollection(trailsRef.current));
    } catch {
      /* style is mid-swap — style.load will re-apply */
    }
  }, []);

  const installOverlays = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    try {
      if (!map.getSource(RING_SOURCE)) {
        map.addSource(RING_SOURCE, { type: "geojson", data: ringsFeatureCollection(ringsRef.current) });
      }
      if (!map.getSource(ARC_SOURCE)) {
        map.addSource(ARC_SOURCE, { type: "geojson", data: arcsFeatureCollection(arcsRef.current) });
      }
      if (!map.getSource(TRAIL_SOURCE)) {
        map.addSource(TRAIL_SOURCE, { type: "geojson", data: trailsFeatureCollection(trailsRef.current) });
      }

      if (!map.getLayer("gip-rings-fill")) {
        map.addLayer({
          id: "gip-rings-fill",
          type: "fill",
          source: RING_SOURCE,
          paint: { "fill-color": ["get", "color"], "fill-opacity": ["get", "opacity"] },
        });
      }
      if (!map.getLayer("gip-rings-outline")) {
        map.addLayer({
          id: "gip-rings-outline",
          type: "line",
          source: RING_SOURCE,
          paint: {
            "line-color": ["get", "color"],
            "line-width": 1.3,
            "line-opacity": 0.85,
            "line-dasharray": [2, 1.6],
          },
        });
      }
      if (!map.getLayer("gip-arcs-line")) {
        map.addLayer({
          id: "gip-arcs-line",
          type: "line",
          source: ARC_SOURCE,
          paint: {
            "line-color": ["get", "color"],
            "line-width": 1.8,
            "line-opacity": ["get", "opacity"],
            "line-dasharray": [2.2, 1.4],
          },
        });
      }
      if (!map.getLayer("gip-trails-glow")) {
        map.addLayer({
          id: "gip-trails-glow",
          type: "line",
          source: TRAIL_SOURCE,
          paint: {
            "line-color": ["get", "color"],
            "line-width": 9,
            "line-opacity": 0.22,
            "line-blur": 3,
          },
        });
      }
      if (!map.getLayer("gip-trails-line")) {
        map.addLayer({
          id: "gip-trails-line",
          type: "line",
          source: TRAIL_SOURCE,
          layout: { "line-cap": "round", "line-join": "round" },
          paint: {
            "line-color": ["get", "color"],
            "line-width": 2.8,
            "line-opacity": 0.95,
          },
        });
      }
    } catch {
      /* duplicate source/layer names during a style race — safe to ignore */
    }
  }, []);

  // --- init -----------------------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    let map: MapLibreMap | null = null;

    const slowTimer = setTimeout(() => {
      if (!cancelled) setSlow(true);
    }, 9000);

    (async () => {
      if (!containerRef.current) return;
      try {
        const maplibregl = (await import("maplibre-gl")).default;
        if (cancelled) return;

        map = new maplibregl.Map({
          container: containerRef.current,
          style: buildStyle("dark"),
          center: center ?? [129.1, 35.17],
          zoom: center ? Math.max(zoom, 4.2) : zoom,
          // "19+" means zoom level 19 and beyond: allow the camera to reach 22 while
          // the public raster tiles (native up to 19) are overzoomed by MapLibre.
          maxZoom,
          minZoom: 1.2,
          attributionControl: false,
          dragRotate: false,
          pitchWithRotate: false,
        });
        mapRef.current = map;

        map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
        const reportZoom = () => {
          const value = map?.getZoom() ?? zoom;
          setZoomLevel(value);
          onZoomChange?.(value);
        };
        map.on("zoom", reportZoom);
        map.on("zoomend", reportZoom);
        map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-left");
        map.addControl(new maplibregl.ScaleControl({ maxWidth: 120, unit: "metric" }), "bottom-left");

        map.on("style.load", () => installOverlays());
        map.on("load", () => {
          if (cancelled) return;
          clearTimeout(slowTimer);
          setReady(true);
          setSlow(false);
          installOverlays();
          applyOverlays();
          onMapReady?.();
          if (center) {
            map?.jumpTo({ center, zoom });
            map?.flyTo({ center, zoom: Math.max(zoom, 4.4), duration: 2600, essential: true });
            hasFlownRef.current = true;
            lastCenterRef.current = center;
            lastZoomRef.current = zoom;
            setSlowedLock();
          }
        });

        map.on("error", (event) => {
          // Tile 404s are noise; only a style/source failure matters for the boot overlay.
          const message = String((event as { error?: { message?: string } }).error?.message ?? "");
          if (/style|sprite|glyph/i.test(message) && !cancelled) {
            setMapError("지도 스타일을 불러오지 못했습니다. 네트워크를 확인한 뒤 다시 시도하세요.");
          }
        });

        map.on("click", (event) => {
          popupRef.current?.remove();
          popupRef.current = null;
          onMapPickRef.current?.({ latitude: event.lngLat.lat, longitude: event.lngLat.lng });
        });
      } catch (error) {
        if (!cancelled) {
          setMapError(
            error instanceof Error
              ? `지도 엔진(MapLibre GL)을 불러오지 못했습니다: ${error.message}`
              : "지도 엔진(MapLibre GL)을 불러오지 못했습니다.",
          );
        }
      }
    })();

    return () => {
      cancelled = true;
      clearTimeout(slowTimer);
      markersRef.current.forEach((entry) => entry.marker.remove());
      markersRef.current.clear();
      map?.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [retryToken]);

  const setSlowedLock = () => {
    setLocked(true);
    setTimeout(() => setLocked(false), 3200);
  };

  // --- overlays -------------------------------------------------------------
  const ringSignature = useMemo(() => JSON.stringify(rings), [rings]);
  const arcSignature = useMemo(() => JSON.stringify(arcs), [arcs]);
  const trailSignature = useMemo(
    () => JSON.stringify(trails.map((trail) => [trail.id, trail.color, trail.coordinates.length, trail.coordinates.at(-1)])),
    [trails],
  );

  useEffect(() => {
    if (!ready) return;
    installOverlays();
    applyOverlays();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, ringSignature, arcSignature, trailSignature]);

  // --- center / zoom --------------------------------------------------------
  const lastCenterRef = useRef<[number, number] | null>(null);
  const lastZoomRef = useRef<number | null>(null);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !center) return;
    const last = lastCenterRef.current;
    const zoomChanged = lastZoomRef.current !== zoom;
    // Continuous GPS updates must not drag the camera every second: only re-fly when
    // the requested centre moved noticeably (~200 m) or the zoom level changed.
    const moved =
      !last || Math.abs(last[0] - center[0]) > 0.002 || Math.abs(last[1] - center[1]) > 0.002;
    if (!moved && !zoomChanged) return;
    lastCenterRef.current = center;
    lastZoomRef.current = zoom;
    map.flyTo({ center, zoom: Math.max(zoom, 4.2), duration: flyOnCenterChange ? 1600 : 0, essential: true });
  }, [center?.[0], center?.[1], zoom, flyOnCenterChange]);

  // --- zoom presets from a parent ("Z19+", "Z20", "Z21") ---------------------
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !zoomRequest || !ready) return;
    map.flyTo({
      center: map.getCenter(),
      zoom: Math.min(maxZoom, Math.max(1.2, zoomRequest.value)),
      duration: 1100,
      essential: true,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoomRequest?.at, ready]);

  // --- auto-follow the ULTRA 10 m lock at 19+ -------------------------------
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !autoFollowLock || !lockActive || !lockPoint) return;
    if (map.getZoom() >= lockZoom) {
      map.flyTo({ center: lockPoint, duration: 900, essential: true });
      return;
    }
    map.flyTo({ center: lockPoint, zoom: lockZoom, duration: 1200, essential: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lockActive, lockPoint?.[0], lockPoint?.[1], autoFollowLock, ready]);

  // --- markers --------------------------------------------------------------
  const markerSignature = useMemo(() => JSON.stringify(markers), [markers]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    let cancelled = false;
    (async () => {
      const maplibregl = (await import("maplibre-gl")).default;
      if (cancelled) return;

      const instances = markersRef.current;

      for (const marker of markers) {
        const existing = instances.get(marker.id);
        if (existing) {
          // Same marker, new fix: move it instead of recreating it (no flicker at 1 Hz).
          existing.data = marker;
          existing.marker.setLngLat([marker.longitude, marker.latitude]);
          existing.element.style.color = marker.color;
          existing.element.setAttribute("aria-label", marker.label);
          const label = existing.element.querySelector(".gip-marker__label");
          if (label) label.textContent = marker.label;
          continue;
        }

        const element = markerElement({ ...marker, isSelfMarker: marker.kind === "self-ip" || marker.kind === "self-gps" } as MapMarker);
        element.addEventListener("click", (event) => {
          event.stopPropagation();
          const current = instances.get(marker.id)?.data;
          if (!current?.popupHtml) return;
          popupRef.current?.remove();
          popupRef.current = new maplibregl.Popup({ offset: 18, closeButton: true, maxWidth: "280px" })
            .setLngLat([current.longitude, current.latitude])
            .setHTML(current.popupHtml)
            .addTo(map);
        });
        const instance = new maplibregl.Marker({ element, anchor: "center" })
          .setLngLat([marker.longitude, marker.latitude])
          .addTo(map);
        instances.set(marker.id, { marker: instance, element, data: marker });
      }

      const wanted = new Set(markers.map((marker) => marker.id));
      instances.forEach((entry, id) => {
        if (!wanted.has(id)) {
          entry.marker.remove();
          instances.delete(id);
        }
      });

      if (fitMarkers && markers.length > 0) {
        const lngs = markers.map((marker) => marker.longitude);
        const lats = markers.map((marker) => marker.latitude);
        const unique = new Set(markers.map((marker) => `${marker.longitude.toFixed(3)},${marker.latitude.toFixed(3)}`));
        if (unique.size > 1) {
          map.fitBounds(
            [
              [Math.min(...lngs), Math.min(...lats)],
              [Math.max(...lngs), Math.max(...lats)],
            ],
            { padding: 90, maxZoom: 14, duration: 1400 },
          );
        }
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [markerSignature, fitMarkers, ready]);

  // --- style switching ------------------------------------------------------
  const switchStyle = useCallback((key: string) => {
    setStyleKey(key);
    const map = mapRef.current;
    if (map) {
      map.setStyle(buildStyle(key));
      map.once("styledata", () => {
        installOverlays();
        applyOverlays();
      });
    }
  }, [applyOverlays, installOverlays]);

  // --- search ---------------------------------------------------------------
  const runSearch = useCallback(async (text: string) => {
    if (text.trim().length < 2) return;
    setSearching(true);
    setSearchError(null);
    try {
      const data = await apiFetch<{ results: GeocodeResult[] }>(
        `/api/geocode?q=${encodeURIComponent(text.trim())}`,
        undefined,
        { timeoutMs: 6000 },
      );
      setResults(data.results);
      if (data.results.length === 0) setSearchError("검색 결과가 없습니다.");
    } catch (error) {
      setSearchError(
        error instanceof Error && error.name === "AbortError"
          ? "검색 응답이 지연되고 있습니다 (6초 초과)."
          : error instanceof Error
            ? error.message
            : "검색에 실패했습니다.",
      );
    } finally {
      setSearching(false);
    }
  }, []);

  const goTo = useCallback((result: GeocodeResult) => {
    mapRef.current?.flyTo({
      center: [result.longitude, result.latitude],
      zoom: result.type === "country" ? 4.2 : 11,
      duration: 2000,
    });
    setResults([]);
    setQuery(result.city ?? result.label.split(",")[0]);
    setLocked(true);
    setTimeout(() => setLocked(false), 2400);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const node = containerRef.current?.parentElement;
    if (!node) return;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await node.requestFullscreen();
    } catch {
      /* some browsers refuse without a user gesture — ignore */
    }
  }, []);

  const overlayVisible = !dismissed && (!ready || Boolean(mapError));

  return (
    <div className={`relative overflow-hidden rounded-2xl border border-line/80 bg-void ${className}`}>
      <div ref={containerRef} className="absolute inset-0" />

      {overlayVisible && (
        <div className="absolute inset-0 z-10 grid place-items-center bg-void/90 px-6 text-center">
          <div className="max-w-sm">
            {mapError ? (
              <>
                <p className="font-mono text-[11px] uppercase tracking-[0.28em] text-amber">MAP OFFLINE</p>
                <p className="mt-2 text-[11px] leading-relaxed text-slate-400">{mapError}</p>
                <p className="mt-2 text-[10px] leading-relaxed text-slate-500">
                  IP·GPS 데이터와 텔레메트리는 아래 패널에서 계속 사용할 수 있습니다.
                </p>
              </>
            ) : (
              <>
                <div className="mx-auto mb-3 h-8 w-8 animate-spin rounded-full border-2 border-line border-t-neon" />
                <p className="font-mono text-[10px] uppercase tracking-[0.3em] text-slate-500">LOADING MAP DATA...</p>
                {slow && (
                  <p className="mt-2 text-[10px] leading-relaxed text-amber">
                    타일 서버 응답이 지연되고 있습니다. 기다리거나 지도 없이 계속할 수 있습니다.
                  </p>
                )}
              </>
            )}
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setMapError(null);
                  setSlow(false);
                  setDismissed(false);
                  setReady(false);
                  setRetryToken((token) => token + 1);
                }}
                className="btn btn-sm"
              >
                다시 시도
              </button>
              <button type="button" onClick={() => setDismissed(true)} className="btn btn-sm btn-primary">
                지도 없이 계속
              </button>
            </div>
          </div>
        </div>
      )}

      {showScanline && <div className="scanline pointer-events-none absolute inset-0 z-[5]" />}

      {locked && (
        <div className="pointer-events-none absolute left-1/2 top-4 z-20 -translate-x-1/2">
          <div className="animate-fade-up rounded-full border border-neon/50 bg-void/85 px-4 py-1.5 font-mono text-[10px] uppercase tracking-[0.3em] text-neonSoft">
            ◉ TARGET LOCKED
          </div>
        </div>
      )}

      {showSearch && (
        <div className="absolute left-3 right-3 top-3 z-20 sm:right-auto sm:w-80">
          <div className="relative">
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void runSearch(query);
                if (event.key === "Escape") setResults([]);
              }}
              placeholder="국가 / 도시 검색 (예: 부산, Tokyo)"
              className="w-full rounded-lg border border-line/90 bg-void/85 px-3 py-2 pl-9 font-mono text-xs text-slate-200 outline-none backdrop-blur placeholder:text-slate-600 focus:border-neon/60"
            />
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500">⌕</span>
            <button
              type="button"
              onClick={() => void runSearch(query)}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-md px-2 py-1 font-mono text-[9px] tracking-widest text-slate-400 hover:bg-white/5 hover:text-slate-100"
            >
              {searching ? "···" : "FIND"}
            </button>
          </div>
          {(results.length > 0 || searchError) && (
            <div className="mt-1.5 overflow-hidden rounded-lg border border-line bg-deck/95 shadow-deck backdrop-blur">
              {searchError && <p className="px-3 py-2 text-[11px] text-slate-500">{searchError}</p>}
              {results.map((result) => (
                <button
                  key={result.id}
                  type="button"
                  onClick={() => goTo(result)}
                  className="block w-full border-b border-line/40 px-3 py-2 text-left text-[11px] text-slate-300 last:border-0 hover:bg-neon/10 hover:text-white"
                >
                  <span className="mr-1.5 font-mono text-[9px] text-neon/70">{result.type.toUpperCase()}</span>
                  {result.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="absolute left-3 top-[54px] z-20 flex overflow-hidden rounded-lg border border-line bg-void/85 font-mono text-[9px] tracking-[0.12em] text-slate-400 backdrop-blur">
        <span className="border-r border-line px-2 py-1.5 text-cyan">Z {zoomLevel.toFixed(1)}</span>
        {zoomPresets.map((preset) => (
          <button
            key={preset}
            type="button"
            onClick={() => mapRef.current?.flyTo({ center: mapRef.current.getCenter(), zoom: preset, duration: 900, essential: true })}
            className="px-2 py-1.5 hover:bg-cyan/10 hover:text-cyan"
            title={`줌 레벨 ${preset}로 확대`}
          >
            {preset >= 19.4 ? "19+" : `Z${preset}`}
          </button>
        ))}
        <button
          type="button"
          onClick={() => {
            const map = mapRef.current;
            if (map) map.flyTo({ center: map.getCenter(), zoom: Math.min(maxZoom, map.getZoom() + 1), duration: 420 });
          }}
          className="border-l border-line px-2 py-1.5 hover:text-white"
          title="1단계 확대"
        >
          +
        </button>
        <button
          type="button"
          onClick={() => {
            const map = mapRef.current;
            if (map) map.flyTo({ center: map.getCenter(), zoom: Math.max(1.2, map.getZoom() - 1), duration: 420 });
          }}
          className="border-l border-line px-2 py-1.5 hover:text-white"
          title="1단계 축소"
        >
          −
        </button>
        <span className="border-l border-line px-2 py-1.5 text-slate-600">
          {zoomLevel <= 19 ? `NATIVE≤${nativeMaxZoom}` : "OVERZOOM"}
        </span>
      </div>

      {showStyleSwitch && (
        <div className="absolute right-3 top-3 z-20 flex overflow-hidden rounded-lg border border-line bg-void/85 backdrop-blur">
          {Object.keys(TILE_SOURCES).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => switchStyle(key)}
              className={`px-2.5 py-1.5 font-mono text-[9px] tracking-[0.16em] transition ${
                styleKey === key ? "bg-neon/20 text-white" : "text-slate-500 hover:text-slate-200"
              }`}
            >
              {STYLE_LABELS[key]}
            </button>
          ))}
          {showFullscreen && (
            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              title="전체화면"
              className="border-l border-line px-2.5 py-1.5 font-mono text-[11px] text-slate-400 hover:text-white"
            >
              ⛶
            </button>
          )}
        </div>
      )}
    </div>
  );
}
