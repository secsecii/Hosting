/**
 * Geofence evaluation — pure math, safe on client and server.
 *
 * A fence is a circle on the ground. Enter/exit decisions use a small hysteresis
 * band derived from the reported GPS accuracy so a fix that jitters around the
 * boundary does not produce an ENTER/EXIT storm:
 *
 *   inside  when distance <= radius - margin
 *   outside when distance >  radius + margin
 *   unchanged in between
 *
 * `margin` is at least 2 m and grows with the fix's own error.
 */

import { haversineMeters, type GeoPoint } from "@/lib/geo";

export const GEOFENCE_MIN_RADIUS_M = 10;
export const GEOFENCE_MAX_RADIUS_M = 1000;

export interface GeofenceShape {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  radiusM: number;
  active?: boolean;
}

export type FenceState = "INSIDE" | "OUTSIDE";

export interface FenceEvaluation {
  fenceId: string;
  state: FenceState;
  distanceM: number;
  marginM: number;
  event: "ENTER" | "EXIT" | null;
}

export function clampRadius(radiusM: number): number {
  if (!Number.isFinite(radiusM)) return 100;
  return Math.round(Math.min(GEOFENCE_MAX_RADIUS_M, Math.max(GEOFENCE_MIN_RADIUS_M, radiusM)));
}

export function evaluateFence(
  fence: GeofenceShape,
  point: GeoPoint,
  accuracyM: number | null | undefined,
  previous: FenceState | undefined,
): FenceEvaluation {
  const distanceM = haversineMeters(fence, point);
  const marginM = Math.max(2, Math.min(25, (accuracyM ?? 8) * 0.35));
  const enterThreshold = Math.max(0, fence.radiusM - marginM);
  const exitThreshold = fence.radiusM + marginM;

  let state: FenceState;
  if (distanceM <= enterThreshold) state = "INSIDE";
  else if (distanceM > exitThreshold) state = "OUTSIDE";
  else if (previous) state = previous;
  else state = distanceM <= fence.radiusM ? "INSIDE" : "OUTSIDE";

  const event = previous && previous !== state ? (state === "INSIDE" ? "ENTER" : "EXIT") : null;

  return { fenceId: fence.id, state, distanceM, marginM, event };
}

/** Evaluates every active fence and returns only the transitions. */
export function evaluateAll(
  fences: GeofenceShape[],
  point: GeoPoint,
  accuracyM: number | null | undefined,
  states: Record<string, FenceState | undefined>,
): FenceEvaluation[] {
  return fences
    .filter((fence) => fence.active !== false)
    .map((fence) => evaluateFence(fence, point, accuracyM, states[fence.id]));
}

export interface GeofenceEventRecord {
  id: string;
  geofenceId: string;
  fenceName: string;
  type: "ENTER" | "EXIT";
  latitude: number;
  longitude: number;
  distanceM: number | null;
  accuracy: number | null;
  source: string;
  occurredAt: string;
}

export function describeEvent(event: GeofenceEventRecord): string {
  const label = event.type === "ENTER" ? "진입" : "이탈";
  const distance = event.distanceM == null ? "" : ` · 경계 ${Math.round(event.distanceM)}m`;
  return `${event.fenceName} ${label}${distance}`;
}
