/**
 * CSV helpers — pure functions shared by the dashboard, the admin console and the
 * standalone preview's `toCsv` implementation.
 */

export type CsvCell = string | number | boolean | null | undefined;

/** Escapes one cell: quotes, commas, CR/LF and leading formula characters. */
export function csvCell(value: CsvCell): string {
  if (value === null || value === undefined) return "";
  let text = String(value);
  // Spreadsheet formula injection guard (CSV is opened in Excel/Sheets).
  if (/^[=+\-@\t]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function toCsv(headers: string[], rows: CsvCell[][]): string {
  const lines = [headers.map(csvCell).join(",")];
  for (const row of rows) lines.push(row.map(csvCell).join(","));
  // BOM keeps Korean text readable in Excel on Windows.
  return `\ufeff${lines.join("\r\n")}\r\n`;
}

export interface TelemetryReportInput {
  generatedAt: string;
  plan: string;
  user: string | null;
  ip: {
    address: string | null;
    country: string | null;
    city: string | null;
    /** v3 hierarchy */ state?: string | null;
    district?: string | null;
    neighborhood?: string | null;
    road?: string | null;
    isp: string | null;
    asn: string | null;
    risk: number | null;
    accuracyM: number | null;
    latitude: number | null;
    longitude: number | null;
  } | null;
  gps: {
    grade: string;
    accuracyM: number | null;
    latitude: number | null;
    longitude: number | null;
    fixes: number;
    distanceM: number;
    simulated: boolean;
  } | null;
  targets: {
    ip: string;
    city: string | null;
    country: string | null;
    /** v3 hierarchy */ state?: string | null;
    district?: string | null;
    neighborhood?: string | null;
    road?: string | null;
    isp: string | null;
    asn: string | null;
    risk: number | null;
    latitude: number | null;
    longitude: number | null;
    distanceFromMeM: number | null;
  }[];
  geofenceEvents: {
    fence: string;
    type: string;
    at: string;
    distanceM: number | null;
    latitude: number | null;
    longitude: number | null;
  }[];
}

/**
 * Builds the "full analysis report" CSV unlocked by PRO / PREMIUM+.
 * Sections are separated by a blank line so one file carries IP, GPS, target and
 * geofence data without losing column alignment.
 */
export function buildReportCsv(input: TelemetryReportInput): string {
  const blocks: string[] = [];

  blocks.push(
    toCsv(["SECTION", "FIELD", "VALUE"], [
      ["META", "APP", "GLOBAL IP TRACKER"],
      ["META", "VERSION", "3.1.0"],
      ["META", "GENERATED_AT", input.generatedAt],
      ["META", "PLAN", input.plan],
      ["META", "USER", input.user ?? "guest"],
    ]),
  );

  if (input.ip) {
    blocks.push(
      toCsv(
        ["IP", "COUNTRY", "STATE", "CITY", "DISTRICT", "NEIGHBORHOOD", "ROAD", "ISP", "ASN", "RISK", "ACCURACY_M", "LATITUDE", "LONGITUDE"],
        [
          [
            input.ip.address,
            input.ip.country,
            input.ip.state ?? null,
            input.ip.city,
            input.ip.district ?? null,
            input.ip.neighborhood ?? null,
            input.ip.road ?? null,
            input.ip.isp,
            input.ip.asn,
            input.ip.risk,
            input.ip.accuracyM,
            input.ip.latitude,
            input.ip.longitude,
          ],
        ],
      ),
    );
  }

  if (input.gps) {
    blocks.push(
      toCsv(
        ["GRADE", "ACCURACY_M", "LATITUDE", "LONGITUDE", "FIXES", "DISTANCE_M", "SIMULATED"],
        [
          [
            input.gps.grade,
            input.gps.accuracyM,
            input.gps.latitude,
            input.gps.longitude,
            input.gps.fixes,
            input.gps.distanceM,
            input.gps.simulated ? "YES" : "NO",
          ],
        ],
      ),
    );
  }

  if (input.targets.length > 0) {
    blocks.push(
      toCsv(
        [
          "TARGET_IP",
          "COUNTRY",
          "STATE",
          "CITY",
          "DISTRICT",
          "NEIGHBORHOOD",
          "ROAD",
          "ISP",
          "ASN",
          "RISK",
          "LATITUDE",
          "LONGITUDE",
          "DISTANCE_FROM_ME_M",
        ],
        input.targets.map((target) => [
          target.ip,
          target.country,
          target.state ?? null,
          target.city,
          target.district ?? null,
          target.neighborhood ?? null,
          target.road ?? null,
          target.isp,
          target.asn,
          target.risk,
          target.latitude,
          target.longitude,
          target.distanceFromMeM,
        ]),
      ),
    );
  }

  if (input.geofenceEvents.length > 0) {
    blocks.push(
      toCsv(
        ["GEOFENCE", "EVENT", "OCCURRED_AT", "DISTANCE_M", "LATITUDE", "LONGITUDE"],
        input.geofenceEvents.map((event) => [
          event.fence,
          event.type,
          event.at,
          event.distanceM,
          event.latitude,
          event.longitude,
        ]),
      ),
    );
  }

  return blocks.join("\r\n");
}
