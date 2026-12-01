/**
 * Geodesy helpers for precision tracking.
 *
 * Everything here is pure math and safe to import from client components:
 * great-circle distance/bearing, geodesic arcs for the map, accuracy circles,
 * accuracy grading, and a light jitter filter (EMA + optional Kalman-ish gain).
 */

export const EARTH_RADIUS_M = 6371008.8;

export interface GeoPoint {
  latitude: number;
  longitude: number;
}

export interface TrackSample {
  latitude: number;
  longitude: number;
  accuracy: number | null;
  altitude: number | null;
  altitudeAccuracy: number | null;
  speed: number | null;
  heading: number | null;
  timestamp: number;
}

export type AccuracyGrade =
  | "ULTRA"
  | "EXACT"
  | "GOOD"
  | "COARSE"
  | "IP-APPROX"
  | "SIMULATED"
  | "UNKNOWN";

/**
 * Accuracy bands (metres). ULTRA is the v2 "10 m lock" target; IP lookups are
 * always reported as IP-APPROX (~15 km) and never dressed up as GPS.
 */
export const ACCURACY_BANDS = {
  ULTRA: 10,
  EXACT: 25,
  GOOD: 50,
} as const;

/** Nominal user-equivalent range error used for the HDOP estimate. */
export const NOMINAL_UERE_M = 5;

const toRad = (degrees: number) => (degrees * Math.PI) / 180;
const toDeg = (radians: number) => (radians * 180) / Math.PI;

function normalizeLongitude(lng: number): number {
  let value = lng;
  while (value > 180) value -= 360;
  while (value < -180) value += 360;
  return value;
}

/** Great-circle distance in metres (haversine). */
export function haversineMeters(a: GeoPoint, b: GeoPoint): number {
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Initial bearing (forward azimuth) from a to b, 0–360°. */
export function bearingDegrees(a: GeoPoint, b: GeoPoint): number {
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

const COMPASS = [
  "N",
  "NNE",
  "NE",
  "ENE",
  "E",
  "ESE",
  "SE",
  "SSE",
  "S",
  "SSW",
  "SW",
  "WSW",
  "W",
  "WNW",
  "NW",
  "NNW",
];

export function compassPoint(degrees: number): string {
  const index = Math.round(((degrees % 360) + 360) % 360 / 22.5) % 16;
  return COMPASS[index];
}

/** Point reached from `origin` along `bearing` for `distanceMeters`. */
export function destinationPoint(origin: GeoPoint, bearing: number, distanceMeters: number): GeoPoint {
  const angular = distanceMeters / EARTH_RADIUS_M;
  const lat1 = toRad(origin.latitude);
  const lng1 = toRad(origin.longitude);
  const brg = toRad(bearing);
  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(angular) + Math.cos(lat1) * Math.sin(angular) * Math.cos(brg),
  );
  const lng2 =
    lng1 +
    Math.atan2(
      Math.sin(brg) * Math.sin(angular) * Math.cos(lat1),
      Math.cos(angular) - Math.sin(lat1) * Math.sin(lat2),
    );
  return { latitude: toDeg(lat2), longitude: normalizeLongitude(toDeg(lng2)) };
}

/** Closed GeoJSON ring approximating a circle of `radiusMeters` around a point. */
export function circlePolygon(
  center: GeoPoint,
  radiusMeters: number,
  steps = 72,
): [number, number][] {
  const ring: [number, number][] = [];
  for (let index = 0; index <= steps; index += 1) {
    const point = destinationPoint(center, (index / steps) * 360, radiusMeters);
    ring.push([point.longitude, point.latitude]);
  }
  return ring;
}

/**
 * Great-circle (geodesic) interpolation between two points.
 * Rendered on Web Mercator it curves like a flight path, unlike a straight lng/lat line.
 */
export function geodesicArc(a: GeoPoint, b: GeoPoint, steps = 72): [number, number][] {
  const lat1 = toRad(a.latitude);
  const lng1 = toRad(a.longitude);
  const lat2 = toRad(b.latitude);
  const lng2 = toRad(b.longitude);
  const d =
    2 *
    Math.asin(
      Math.min(
        1,
        Math.sqrt(
          Math.sin((lat2 - lat1) / 2) ** 2 +
            Math.cos(lat1) * Math.cos(lat2) * Math.sin((lng2 - lng1) / 2) ** 2,
        ),
      ),
    );
  if (d === 0) {
    return [
      [a.longitude, a.latitude],
      [b.longitude, b.latitude],
    ];
  }
  const coordinates: [number, number][] = [];
  for (let index = 0; index <= steps; index += 1) {
    const fraction = index / steps;
    const sinD = Math.sin(d);
    const wa = Math.sin((1 - fraction) * d) / sinD;
    const wb = Math.sin(fraction * d) / sinD;
    const x = wa * Math.cos(lat1) * Math.cos(lng1) + wb * Math.cos(lat2) * Math.cos(lng2);
    const y = wa * Math.cos(lat1) * Math.sin(lng1) + wb * Math.cos(lat2) * Math.sin(lng2);
    const z = wa * Math.sin(lat1) + wb * Math.sin(lat2);
    const lat = Math.atan2(z, Math.sqrt(x * x + y * y));
    const lng = Math.atan2(y, x);
    coordinates.push([toDeg(lng), toDeg(lat)]);
  }
  return coordinates;
}

export function formatDistance(meters: number | null | undefined): string {
  if (meters == null || !Number.isFinite(meters)) return "—";
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(meters < 10000 ? 2 : 1)} km`;
}

export function formatBearing(degrees: number | null | undefined): string {
  if (degrees == null || !Number.isFinite(degrees)) return "—";
  return `${Math.round(degrees)}° ${compassPoint(degrees)}`;
}

export function metersPerSecondToKmh(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  return value * 3.6;
}

export interface GradeInfo {
  grade: AccuracyGrade;
  label: string;
  tone: "mint" | "cyan" | "amber" | "red" | "slate" | "violet";
  hint: string;
}

/**
 * Accuracy grading shown in the HUD.
 *   ULTRA  ≤ 10 m  (v2 target — "10 m lock")
 *   EXACT  ≤ 25 m
 *   GOOD   ≤ 50 m
 *   COARSE > 50 m
 */
export function accuracyGrade(
  accuracyMeters: number | null | undefined,
  options: { simulated?: boolean; source?: "gps" | "ip" } = {},
): GradeInfo {
  if (options.source === "ip") {
    return {
      grade: "IP-APPROX",
      label: "~15km",
      tone: "amber",
      hint: "IP 데이터베이스 기반 추정 (도시 단위)",
    };
  }
  if (options.simulated) {
    return {
      grade: "SIMULATED",
      label: options.simulated ? "DEMO" : "",
      tone: "violet",
      hint: "실제 GPS가 아닌 데모 시뮬레이션",
    };
  }
  if (accuracyMeters == null || !Number.isFinite(accuracyMeters)) {
    return { grade: "UNKNOWN", label: "—", tone: "slate", hint: "정확도를 확인할 수 없습니다" };
  }
  if (accuracyMeters <= ACCURACY_BANDS.ULTRA) {
    return { grade: "ULTRA", label: `≤${ACCURACY_BANDS.ULTRA}m`, tone: "mint", hint: "초정밀 락 · 10m 이내" };
  }
  if (accuracyMeters <= ACCURACY_BANDS.EXACT) {
    return { grade: "EXACT", label: `≤${ACCURACY_BANDS.EXACT}m`, tone: "cyan", hint: "고정밀 GPS" };
  }
  if (accuracyMeters <= ACCURACY_BANDS.GOOD) {
    return { grade: "GOOD", label: `≤${ACCURACY_BANDS.GOOD}m`, tone: "cyan", hint: "양호한 GPS" };
  }
  return {
    grade: "COARSE",
    label: `±${Math.round(accuracyMeters)}m`,
    tone: "red",
    hint: "신호가 약합니다 (실내·지하 가능성)",
  };
}

/**
 * HDOP-style dilution of precision estimate.
 * Browsers do not expose satellite geometry, so we derive an approximation from
 * the reported accuracy relative to a nominal ~5 m UERE and clamp it to 0.6–8.0.
 * This is an estimate for display, not a measured DOP value.
 */
export function estimateHdop(accuracyMeters: number | null | undefined): number | null {
  if (accuracyMeters == null || !Number.isFinite(accuracyMeters)) return null;
  const value = accuracyMeters / NOMINAL_UERE_M;
  return Math.round(Math.min(8, Math.max(0.6, value)) * 10) / 10;
}

export interface SignalQuality {
  bars: number;
  label: string;
  tone: "mint" | "cyan" | "amber" | "red" | "slate";
}

/** 0–5 bar signal meter derived from the accuracy band. */
export function signalQuality(accuracyMeters: number | null | undefined): SignalQuality {
  if (accuracyMeters == null || !Number.isFinite(accuracyMeters)) {
    return { bars: 0, label: "NO FIX", tone: "slate" };
  }
  if (accuracyMeters <= 5) return { bars: 5, label: "EXCELLENT", tone: "mint" };
  if (accuracyMeters <= 10) return { bars: 4, label: "ULTRA", tone: "mint" };
  if (accuracyMeters <= 25) return { bars: 3, label: "STRONG", tone: "cyan" };
  if (accuracyMeters <= 50) return { bars: 2, label: "FAIR", tone: "amber" };
  return { bars: 1, label: "WEAK", tone: "red" };
}

export interface LockState {
  locked: boolean;
  label: string;
  hint: string;
}

/** ULTRA lock indicator: true when a fix is within the 10 m target band. */
export function lockState(
  accuracyMeters: number | null | undefined,
  options: { simulated?: boolean } = {},
): LockState {
  if (accuracyMeters != null && accuracyMeters <= ACCURACY_BANDS.ULTRA) {
    return {
      locked: true,
      label: options.simulated ? "ULTRA LOCK · DEMO" : "ULTRA LOCK",
      hint: `정확도 ±${Math.round(accuracyMeters)}m · 10m 이내`,
    };
  }
  return { locked: false, label: "LOCK SEARCH", hint: "10m 이내 진입을 기다리는 중" };
}

export interface WeightedSample {
  latitude: number;
  longitude: number;
  accuracy: number | null;
  timestamp: number;
}

/**
 * Inverse-variance weighted mean of recent fixes.
 * A 4 m fix counts 4× as much as an 8 m fix (weight = 1/σ²), which is the
 * standard way to combine repeated GPS samples before filtering.
 */
export function weightedAverage(samples: WeightedSample[]): GeoPoint | null {
  if (samples.length === 0) return null;
  let totalWeight = 0;
  let lat = 0;
  let lng = 0;
  for (const sample of samples) {
    const sigma = Math.max(1, sample.accuracy ?? 30);
    const weight = 1 / (sigma * sigma);
    totalWeight += weight;
    lat += sample.latitude * weight;
    lng += sample.longitude * weight;
  }
  if (totalWeight === 0) return null;
  return { latitude: lat / totalWeight, longitude: lng / totalWeight };
}

/**
 * Minimal 2-D Kalman filter (constant-position model) for lat/lng.
 *
 * State: position + variance (metres²). Each fix is a measurement whose variance
 * comes from the device accuracy; between fixes the variance grows with elapsed
 * time (process noise). The Kalman gain therefore leans on fresh, precise fixes
 * and smooths noisy ones — the "simple Kalman" behaviour the UI describes.
 */
export class GeoKalmanFilter {
  private lat: number | null = null;
  private lng: number | null = null;
  private variance = 0;
  private lastTimestamp = 0;
  private readonly processNoiseMps: number;

  constructor(options: { processNoiseMps?: number } = {}) {
    this.processNoiseMps = options.processNoiseMps ?? 0.6;
  }

  reset(): void {
    this.lat = null;
    this.lng = null;
    this.variance = 0;
    this.lastTimestamp = 0;
  }

  get position(): GeoPoint | null {
    return this.lat == null || this.lng == null ? null : { latitude: this.lat, longitude: this.lng };
  }

  get sigmaMeters(): number {
    return Math.sqrt(Math.max(0, this.variance));
  }

  update(
    point: GeoPoint,
    accuracyMeters: number | null | undefined,
    timestamp: number,
    motion?: { speed: number | null; heading: number | null },
  ): { point: GeoPoint; gain: number; variance: number } {
    const sigma = Math.max(1, accuracyMeters ?? 30);
    const measurementVariance = sigma * sigma;

    if (this.lat == null || this.lng == null) {
      this.lat = point.latitude;
      this.lng = point.longitude;
      this.variance = measurementVariance;
      this.lastTimestamp = timestamp;
      return { point: { ...point }, gain: 1, variance: this.variance };
    }

    const seconds = Math.max(0, (timestamp - this.lastTimestamp) / 1000);
    // Constant-velocity prediction: shift the estimate along the reported course
    // before applying the measurement, so a walking target does not trail behind.
    const speed = motion?.speed != null && Number.isFinite(motion.speed) ? Math.max(0, motion.speed) : 0;
    if (seconds > 0 && speed > 0.2 && motion?.heading != null) {
      const step = speed * seconds;
      const headingRad = (motion.heading * Math.PI) / 180;
      this.lat += (step * Math.cos(headingRad)) / 111_320;
      this.lng += (step * Math.sin(headingRad)) / (111_320 * Math.cos((this.lat * Math.PI) / 180));
    }

    // Process noise: plausible movement between fixes (base drift + speed term).
    const motionMetres = this.processNoiseMps * seconds + speed * seconds * 0.25 + 0.3;
    const predictedVariance = this.variance + motionMetres * motionMetres;
    const gain = predictedVariance / (predictedVariance + measurementVariance);

    this.lat += gain * (point.latitude - this.lat);
    this.lng += gain * (point.longitude - this.lng);
    this.variance = Math.max(0.25, (1 - gain) * predictedVariance);
    this.lastTimestamp = timestamp;

    return {
      point: { latitude: this.lat, longitude: this.lng },
      gain,
      variance: this.variance,
    };
  }
}

/** Fixed-size ring buffer of recent fixes with a weighted-mean view. */
export class SampleWindow {
  private readonly capacity: number;
  private samples: WeightedSample[] = [];

  constructor(capacity = 10) {
    this.capacity = Math.max(1, capacity);
  }

  push(sample: WeightedSample): void {
    this.samples.push(sample);
    if (this.samples.length > this.capacity) this.samples.shift();
  }

  clear(): void {
    this.samples = [];
  }

  get size(): number {
    return this.samples.length;
  }

  all(): readonly WeightedSample[] {
    return this.samples;
  }

  average(): GeoPoint | null {
    return weightedAverage(this.samples);
  }
}


/**
 * Light jitter filter.
 *
 * `alpha` blends the previous filtered fix with the new one (EMA). When the new
 * fix is much more accurate than the running estimate we trust it more; when it
 * is noisy we lean on the previous value. This is the "simple Kalman" behaviour
 * used for the optional smoothing switch.
 */
export function smoothSample(
  previous: TrackSample | null,
  next: TrackSample,
  smoothingEnabled: boolean,
): TrackSample {
  if (!previous || !smoothingEnabled) return next;

  const previousWeight = Math.min(
    0.82,
    Math.max(0.2, ((next.accuracy ?? 30) ** 2) / (((next.accuracy ?? 30) ** 2) + ((previous.accuracy ?? 30) ** 2) + 1)),
  );

  const blend = (a: number | null, b: number | null) =>
    a == null || b == null ? (b ?? a) : a + (b - a) * previousWeight;

  const headingDelta = (() => {
    if (previous.heading == null || next.heading == null) return null;
    let diff = next.heading - previous.heading;
    while (diff > 180) diff -= 360;
    while (diff < -180) diff += 360;
    return (previous.heading + diff * previousWeight + 360) % 360;
  })();

  return {
    latitude: blend(previous.latitude, next.latitude) ?? next.latitude,
    longitude: blend(previous.longitude, next.longitude) ?? next.longitude,
    accuracy: next.accuracy,
    altitude: blend(previous.altitude, next.altitude),
    altitudeAccuracy: next.altitudeAccuracy,
    speed: blend(previous.speed, next.speed),
    heading: headingDelta,
    timestamp: next.timestamp,
  };
}

/** Speed / heading derived from two fixes, used when the device does not report them. */
export function deriveMotion(
  previous: TrackSample | null,
  next: TrackSample,
): { speed: number | null; heading: number | null; displacement: number } {
  if (!previous) return { speed: null, heading: null, displacement: 0 };
  const seconds = Math.max(0.001, (next.timestamp - previous.timestamp) / 1000);
  const displacement = haversineMeters(previous, next);
  const speed = next.speed ?? displacement / seconds;
  const heading =
    next.heading ?? (displacement > 1.5 ? bearingDegrees(previous, next) : previous.heading ?? null);
  return { speed, heading, displacement };
}

export function sampleToPoint(sample: TrackSample): GeoPoint {
  return { latitude: sample.latitude, longitude: sample.longitude };
}

/** Cumulative distance of a trail, skipping jumps smaller than the noise floor. */
export function trailDistanceMeters(trail: GeoPoint[], noiseFloorM = 1): number {
  let total = 0;
  for (let index = 1; index < trail.length; index += 1) {
    const step = haversineMeters(trail[index - 1], trail[index]);
    if (step >= noiseFloorM) total += step;
  }
  return total;
}

export function riskColor(score: number): string {
  if (score >= 60) return "#ef4444";
  if (score >= 25) return "#fbbf24";
  return "#34d399";
}
