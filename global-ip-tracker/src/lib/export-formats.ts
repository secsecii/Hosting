/**
 * Route export formats (client-safe, no DOM / Node imports).
 *
 * GPX (Garmin / GPS apps), KML (Google Earth) and JSON/CSV of the recorded
 * trajectory. Every point carries its accuracy, speed, altitude, heading and
 * (when reverse geocoding resolved it) the 동/읍/면 name.
 */

import { toCsv } from "@/lib/csv";
import type { TrajectoryPoint } from "@/types";

function xmlEscape(value: string | number | null | undefined): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function isoOf(timestamp: number): string {
  return new Date(timestamp).toISOString();
}

export interface RouteExportInput {
  name: string;
  points: TrajectoryPoint[];
  /** Optional named waypoints to embed. */
  waypoints?: { name: string; latitude: number; longitude: number; note?: string | null }[];
  plan?: string | null;
  simulated?: boolean;
}

/** GPX 1.1 track with per-point accuracy/speed extensions. */
export function buildGpx(input: RouteExportInput): string {
  const { name, points, waypoints = [], simulated } = input;
  const lines: string[] = [];
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push(
    '<gpx version="1.1" creator="GLOBAL IP TRACKER v3.0.0" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gip="https://global-ip-tracker.local/gpx/1">',
  );
  lines.push("  <metadata>");
  lines.push(`    <name>${xmlEscape(name)}</name>`);
  lines.push(`    <time>${isoOf(Date.now())}</time>`);
  lines.push(
    `    <desc>${xmlEscape(
      `GLOBAL IP TRACKER v3.0.0 route export${simulated ? " (SIMULATED GPS — not a real position)" : ""}`,
    )}</desc>`,
  );
  lines.push("  </metadata>");
  for (const point of waypoints) {
    lines.push(`  <wpt lat="${point.latitude.toFixed(6)}" lon="${point.longitude.toFixed(6)}">`);
    lines.push(`    <name>${xmlEscape(point.name)}</name>`);
    if (point.note) lines.push(`    <desc>${xmlEscape(point.note)}</desc>`);
    lines.push("  </wpt>");
  }
  lines.push("  <trk>");
  lines.push(`    <name>${xmlEscape(name)}</name>`);
  lines.push(`    <type>${simulated ? "simulated" : "gps"}</type>`);
  lines.push("    <trkseg>");
  for (const point of points) {
    lines.push(`      <trkpt lat="${point.latitude.toFixed(6)}" lon="${point.longitude.toFixed(6)}">`);
    if (point.altitude != null) lines.push(`        <ele>${point.altitude.toFixed(1)}</ele>`);
    lines.push(`        <time>${isoOf(point.timestamp)}</time>`);
    lines.push("        <extensions>");
    if (point.accuracy != null) lines.push(`          <gip:accuracy>${point.accuracy.toFixed(1)}</gip:accuracy>`);
    if (point.speed != null) lines.push(`          <gip:speed>${point.speed.toFixed(2)}</gip:speed>`);
    if (point.heading != null) lines.push(`          <gip:heading>${point.heading.toFixed(1)}</gip:heading>`);
    if (point.neighborhood) lines.push(`          <gip:neighborhood>${xmlEscape(point.neighborhood)}</gip:neighborhood>`);
    lines.push("        </extensions>");
    lines.push("      </trkpt>");
  }
  lines.push("    </trkseg>");
  lines.push("  </trk>");
  lines.push("</gpx>");
  return lines.join("\n");
}

/** KML 2.2 document with a LineString track and placemarks. */
export function buildKml(input: RouteExportInput): string {
  const { name, points, waypoints = [], simulated } = input;
  const coordinates = points
    .map((point) => `${point.longitude.toFixed(6)},${point.latitude.toFixed(6)},${(point.altitude ?? 0).toFixed(1)}`)
    .join(" ");
  const lines: string[] = [];
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push('<kml xmlns="http://www.opengis.net/kml/2.2">');
  lines.push("  <Document>");
  lines.push(`    <name>${xmlEscape(`GLOBAL IP TRACKER · ${name}`)}</name>`);
  lines.push(
    `    <description>${xmlEscape(
      `v3.0.0 route export · ${points.length} points${simulated ? " · SIMULATED GPS" : ""}`,
    )}</description>`);
  lines.push('    <Style id="gip-track"><LineStyle><color>ff22d3ee</color><width>3</width></LineStyle></Style>');
  for (const point of waypoints) {
    lines.push("    <Placemark>");
    lines.push(`      <name>${xmlEscape(point.name)}</name>`);
    if (point.note) lines.push(`      <description>${xmlEscape(point.note)}</description>`);
    lines.push(`      <Point><coordinates>${point.longitude.toFixed(6)},${point.latitude.toFixed(6)},0</coordinates></Point>`);
    lines.push("    </Placemark>");
  }
  if (points.length >= 2) {
    lines.push("    <Placemark>");
    lines.push(`      <name>${xmlEscape(name)}</name>`);
    lines.push("      <styleUrl>#gip-track</styleUrl>");
    lines.push("      <LineString>");
    lines.push("        <tessellate>1</tessellate>");
    lines.push("        <altitudeMode>clampToGround</altitudeMode>");
    lines.push(`        <coordinates>${coordinates}</coordinates>`);
    lines.push("      </LineString>");
    lines.push("    </Placemark>");
  }
  lines.push("  </Document>");
  lines.push("</kml>");
  return lines.join("\n");
}

/** JSON payload for the route (keeps every field the UI shows). */
export function buildRouteJson(input: RouteExportInput): string {
  return JSON.stringify(
    {
      app: "GLOBAL IP TRACKER",
      version: "3.0.0",
      kind: "trajectory",
      name: input.name,
      plan: input.plan ?? "GUEST",
      simulated: Boolean(input.simulated),
      exportedAt: new Date().toISOString(),
      pointCount: input.points.length,
      points: input.points.map((point) => ({
        latitude: point.latitude,
        longitude: point.longitude,
        accuracyM: point.accuracy,
        altitudeM: point.altitude,
        speedMps: point.speed,
        headingDeg: point.heading,
        neighborhood: point.neighborhood ?? null,
        at: isoOf(point.timestamp),
      })),
      waypoints: input.waypoints ?? [],
    },
    null,
    2,
  );
}

/** CSV with the 동/읍/면 column the brief asks for. */
export function buildRouteCsv(input: RouteExportInput): string {
  return toCsv(
    [
      "INDEX",
      "TIMESTAMP",
      "LATITUDE",
      "LONGITUDE",
      "ACCURACY_M",
      "ALTITUDE_M",
      "SPEED_MPS",
      "HEADING_DEG",
      "NEIGHBORHOOD",
      "SIMULATED",
    ],
    input.points.map((point, index) => [
      index + 1,
      isoOf(point.timestamp),
      point.latitude,
      point.longitude,
      point.accuracy,
      point.altitude,
      point.speed,
      point.heading,
      point.neighborhood ?? "",
      input.simulated ? "YES" : "NO",
    ]),
  );
}
