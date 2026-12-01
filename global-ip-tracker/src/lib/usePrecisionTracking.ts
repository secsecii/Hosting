"use client";

/**
 * Precision tracking engine (GPS).
 *
 *  • navigator.geolocation.watchPosition with enableHighAccuracy / maximumAge 0 / timeout 10s
 *  • optional jitter smoothing (EMA + accuracy-weighted gain)
 *  • breadcrumb trail + cumulative distance
 *  • clear separation of a [SIMULATED] demo track from real device GPS
 *
 * Nothing here leaves the browser: samples are only rendered locally unless the
 * user explicitly starts a group location share elsewhere in the app.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  GeoKalmanFilter,
  SampleWindow,
  deriveMotion,
  estimateHdop,
  haversineMeters,
  lockState,
  smoothSample,
  trailDistanceMeters,
  type GeoPoint,
  type TrackSample,
} from "@/lib/geo";

export type TrackStatus = "idle" | "requesting" | "live" | "simulated" | "error";

export interface TrackerState {
  status: TrackStatus;
  sample: TrackSample | null;
  trail: GeoPoint[];
  distanceM: number;
  intervalMs: number | null;
  smoothing: boolean;
  simulated: boolean;
  insecureContext: boolean;
  canSimulate: boolean;
  error: string | null;
  fixCount: number;
  lastFixAt: number | null;
  /** HDOP-style approximation derived from accuracy (null until first fix). */
  hdop: number | null;
  /** True while the filtered fix is inside the 10 m ULTRA band. */
  locked: boolean;
  /** Fixes currently inside the weighted-average window (max 10). */
  windowSize: number;
  /** Last Kalman gain — 1.0 on the first fix, lower when smoothing heavily. */
  filterGain: number | null;
  /** v3: timestamped fixes for trajectory playback / GPX export. */
  track: TrackSample[];
}

export interface UsePrecisionTracking extends TrackerState {
  start: () => void;
  stop: () => void;
  startSimulation: () => void;
  clearTrail: () => void;
  toggleSmoothing: () => void;
}

const GPS_OPTIONS: PositionOptions = {
  enableHighAccuracy: true,
  maximumAge: 0,
  timeout: 10_000,
};

/** Fallback demo origin — Mangmi-dong, Suyeong-gu, Busan (the app's home city). */
const DEFAULT_SIMULATION_ORIGIN: GeoPoint = { latitude: 35.1724, longitude: 129.1014 };

function isInsecureContext(): boolean {
  if (typeof window === "undefined") return false;
  if (window.isSecureContext) return false;
  const protocol = window.location.protocol;
  return protocol !== "https:" && !/^(localhost|127\.0\.0\.1)$/.test(window.location.hostname);
}

function explainGeoError(error: GeolocationPositionError): string {
  switch (error.code) {
    case error.PERMISSION_DENIED:
      return "위치 권한이 거부되었습니다. 브라우저 주소창의 자물쇠/설정에서 위치 권한을 '허용'으로 바꾼 뒤 다시 시도하세요.";
    case error.POSITION_UNAVAILABLE:
      return "GPS 신호를 찾지 못했습니다. 하늘이 보이는 곳에서 다시 시도하거나 시뮬레이션 모드를 사용하세요.";
    case error.TIMEOUT:
      return "GPS 응답이 10초 안에 오지 않았습니다. 실외로 이동해 다시 시도하거나 시뮬레이션 모드를 사용하세요.";
    default:
      return "위치 정보를 가져오지 못했습니다.";
  }
}

export function usePrecisionTracking(
  options: { simulationOrigin?: GeoPoint; maxTrailPoints?: number } = {},
): UsePrecisionTracking {
  const maxTrailPoints = options.maxTrailPoints ?? 900;
  const simulationOrigin = options.simulationOrigin ?? DEFAULT_SIMULATION_ORIGIN;

  const [state, setState] = useState<TrackerState>({
    status: "idle",
    sample: null,
    trail: [],
    distanceM: 0,
    intervalMs: null,
    smoothing: true,
    simulated: false,
    insecureContext: false,
    canSimulate: true,
    error: null,
    fixCount: 0,
    lastFixAt: null,
    hdop: null,
    locked: false,
    windowSize: 0,
    filterGain: null,
    track: [],
  });

  const watchRef = useRef<number | null>(null);
  const simTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const rawLastRef = useRef<TrackSample | null>(null);
  const filteredRef = useRef<TrackSample | null>(null);
  const trailRef = useRef<GeoPoint[]>([]);
  const smoothingRef = useRef(true);
  const lastRenderRef = useRef(0);
  const simStepRef = useRef(0);
  /** ULTRA-EXACT engine: inverse-variance window + constant-position Kalman filter. */
  const windowRef = useRef(new SampleWindow(10));
  const kalmanRef = useRef(new GeoKalmanFilter({ processNoiseMps: 0.6 }));
  const gainRef = useRef<number | null>(null);
  const trackRef = useRef<TrackSample[]>([]);
  const MAX_TRACK_POINTS = 600;

  useEffect(() => {
    setState((prev) => ({ ...prev, insecureContext: isInsecureContext() }));
  }, []);

  const stopTimers = useCallback(() => {
    if (watchRef.current != null && typeof navigator !== "undefined" && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchRef.current);
    }
    watchRef.current = null;
    if (simTimerRef.current) clearInterval(simTimerRef.current);
    simTimerRef.current = null;
  }, []);

  useEffect(() => stopTimers, [stopTimers]);

  const commit = useCallback(
    (sample: TrackSample, status: TrackStatus, simulated: boolean, extra: Partial<TrackerState> = {}) => {
      const now = Date.now();
      const previous = filteredRef.current;
      const motion = deriveMotion(previous, sample);
      const enriched: TrackSample = {
        ...sample,
        speed: sample.speed ?? motion.speed,
        heading: sample.heading ?? motion.heading,
      };
      const filtered = smoothSample(previous, enriched, smoothingRef.current);

      // --- ULTRA-EXACT engine ------------------------------------------------
      // 1) remember the fix in the 10-sample weighted window;
      // 2) feed it to the Kalman filter, whose output is the stabilised position.
      windowRef.current.push({
        latitude: enriched.latitude,
        longitude: enriched.longitude,
        accuracy: enriched.accuracy,
        timestamp: enriched.timestamp,
      });
      const kalman = kalmanRef.current.update(
        { latitude: enriched.latitude, longitude: enriched.longitude },
        enriched.accuracy,
        enriched.timestamp,
        { speed: enriched.speed, heading: enriched.heading },
      );
      gainRef.current = kalman.gain;
      // Keep coordinates accurate when smoothing is on but the fix is trustworthy.
      const nextSample: TrackSample = {
        ...filtered,
        latitude: smoothingRef.current ? kalman.point.latitude : enriched.latitude,
        longitude: smoothingRef.current ? kalman.point.longitude : enriched.longitude,
        speed: enriched.speed,
        heading: enriched.heading,
        accuracy: enriched.accuracy,
      };
      rawLastRef.current = enriched;
      filteredRef.current = nextSample;

      const lastTrailPoint = trailRef.current[trailRef.current.length - 1];
      // The trail records the raw fix (not the smoothed marker position) so the path
      // follows the device and the cumulative distance is not shortened by filtering.
      const trailPoint: GeoPoint = { latitude: enriched.latitude, longitude: enriched.longitude };
      const step = lastTrailPoint ? haversineMeters(lastTrailPoint, trailPoint) : Infinity;
      // A fix is kept when it moved past the noise floor; a stationary device with a
      // reported speed near zero does not grow the trail (and therefore not the distance).
      const noiseFloor = Math.max(1.2, (enriched.accuracy ?? 10) * 0.15);
      const moving = enriched.speed == null ? true : enriched.speed > 0.45;
      if (!lastTrailPoint || (moving && step >= noiseFloor)) {
        trailRef.current = [...trailRef.current, trailPoint].slice(-maxTrailPoints);
      }
      // Timestamped track for playback, sparklines and GPX/KML export.
      trackRef.current = [...trackRef.current, nextSample].slice(-MAX_TRACK_POINTS);

      if (now - lastRenderRef.current < 250) return;
      lastRenderRef.current = now;

      setState((prev) => ({
        ...prev,
        status,
        simulated,
        sample: nextSample,
        trail: trailRef.current,
        distanceM: trailDistanceMeters(trailRef.current),
        intervalMs: prev.lastFixAt ? now - prev.lastFixAt : prev.intervalMs,
        fixCount: prev.fixCount + 1,
        lastFixAt: now,
        error: null,
        canSimulate: true,
        hdop: estimateHdop(nextSample.accuracy),
        locked: lockState(nextSample.accuracy, { simulated }).locked,
        windowSize: windowRef.current.size,
        filterGain: gainRef.current,
        track: trackRef.current,
        ...extra,
      }));
    },
    [maxTrailPoints],
  );

  const startSimulation = useCallback(() => {
    stopTimers();
    filteredRef.current = null;
    trailRef.current = [];
    trackRef.current = [];
    simStepRef.current = 0;
    windowRef.current.clear();
    kalmanRef.current.reset();
    gainRef.current = null;

    const origin = rawLastRef.current
      ? { latitude: rawLastRef.current.latitude, longitude: rawLastRef.current.longitude }
      : simulationOrigin;

    setState((prev) => ({
      ...prev,
      status: "simulated",
      simulated: true,
      trail: [],
      distanceM: 0,
      sample: null,
      error: null,
      fixCount: 0,
      intervalMs: null,
      lastFixAt: null,
      canSimulate: true,
      hdop: null,
      locked: false,
      windowSize: 0,
      filterGain: null,
      track: [],
    }));

    let bearing = 58;
    let lat = origin.latitude;
    let lng = origin.longitude;

    const emit = () => {
      simStepRef.current += 1;
      const stepIndex = simStepRef.current;
      // Gentle meander so the trail looks like a walking route.
      bearing = (bearing + Math.sin(stepIndex / 9) * 9 + 2) % 360;
      const speed = 1.35 + Math.sin(stepIndex / 5) * 0.35; // m/s ≈ 4.9 km/h
      const distance = speed * 1;
      const dLat = (distance * Math.cos((bearing * Math.PI) / 180)) / 111_320;
      const dLng =
        (distance * Math.sin((bearing * Math.PI) / 180)) / (111_320 * Math.cos((lat * Math.PI) / 180));
      lat += dLat;
      lng += dLng;
      commit(
        {
          latitude: lat,
          longitude: lng,
          // DEMO GPS targets the ULTRA band (3–7 m) so the 10 m lock UI is exercised.
          accuracy: 3 + Math.abs(Math.sin(stepIndex / 4)) * 4,          altitude: 24 + Math.sin(stepIndex / 11) * 2,
          altitudeAccuracy: 4,
          speed,
          heading: bearing,
          timestamp: Date.now(),
        },
        "simulated",
        true,
      );
    };

    // Twin fixes per second make the trail appear quickly; interval readout stays ~500 ms.
    emit();
    simTimerRef.current = setInterval(emit, 1000);
  }, [commit, simulationOrigin, stopTimers]);

  const start = useCallback(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setState((prev) => ({
        ...prev,
        status: "error",
        error: "이 브라우저는 위치 정보(Geolocation)를 지원하지 않습니다. 시뮬레이션 모드로 UI를 확인할 수 있습니다.",
        canSimulate: true,
      }));
      return;
    }
    if (isInsecureContext()) {
      setState((prev) => ({
        ...prev,
        status: "error",
        insecureContext: true,
        error:
          "현재 주소(file:// · content:// · http)에서는 브라우저가 위치 권한을 차단합니다. HTTPS 또는 localhost로 열거나, 아래 '데모 GPS'로 UI를 확인하세요.",
        canSimulate: true,
      }));
      return;
    }

    stopTimers();
    filteredRef.current = null;
    trailRef.current = [];
    trackRef.current = [];
    windowRef.current.clear();
    kalmanRef.current.reset();
    gainRef.current = null;
    setState((prev) => ({
      ...prev,
      status: "requesting",
      simulated: false,
      error: null,
      sample: null,
      trail: [],
      distanceM: 0,
      intervalMs: null,
      lastFixAt: null,
      fixCount: 0,
      hdop: null,
      locked: false,
      windowSize: 0,
      filterGain: null,
      track: [],
    }));

    watchRef.current = navigator.geolocation.watchPosition(
      (position) => {
        const coords = position.coords;
        commit(
          {
            latitude: coords.latitude,
            longitude: coords.longitude,
            accuracy: Number.isFinite(coords.accuracy) ? coords.accuracy : null,
            altitude: coords.altitude != null && Number.isFinite(coords.altitude) ? coords.altitude : null,
            altitudeAccuracy:
              coords.altitudeAccuracy != null && Number.isFinite(coords.altitudeAccuracy)
                ? coords.altitudeAccuracy
                : null,
            speed: coords.speed != null && Number.isFinite(coords.speed) ? coords.speed : null,
            heading: coords.heading != null && Number.isFinite(coords.heading) ? coords.heading : null,
            timestamp: position.timestamp ?? Date.now(),
          },
          "live",
          false,
        );
      },
      (error) => {
        setState((prev) => ({
          ...prev,
          status: "error",
          error: explainGeoError(error),
          canSimulate: true,
        }));
      },
      GPS_OPTIONS,
    );
  }, [commit, stopTimers]);

  const stop = useCallback(() => {
    stopTimers();
    setState((prev) => ({ ...prev, status: "idle" }));
  }, [stopTimers]);

  const clearTrail = useCallback(() => {
    trailRef.current = [];
    trackRef.current = [];
    setState((prev) => ({ ...prev, trail: [], track: [], distanceM: 0 }));
  }, []);

  const toggleSmoothing = useCallback(() => {
    smoothingRef.current = !smoothingRef.current;
    const enabled = smoothingRef.current;
    if (!enabled) filteredRef.current = rawLastRef.current;
    setState((prev) => ({ ...prev, smoothing: enabled }));
  }, []);

  return {
    ...state,
    start,
    stop,
    startSimulation,
    clearTrail,
    toggleSmoothing,
  };
}
