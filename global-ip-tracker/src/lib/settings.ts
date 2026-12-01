export const DEFAULT_SETTINGS = {
  appName: "GLOBAL IP TRACKER",
  version: "3.1.0",
  map: {
    defaultStyle: "dark",
    styles: ["dark", "light", "satellite"],
    initialZoom: 3.4,
    countryZoom: 5.2,
    tileAttribution:
      process.env.NEXT_PUBLIC_TILE_ATTRIBUTION ?? "© OpenStreetMap contributors © CARTO",
  },
  location: {
    minIntervalSec: Number(process.env.NEXT_PUBLIC_LOCATION_MIN_INTERVAL ?? 5),
    maxIntervalSec: Number(process.env.NEXT_PUBLIC_LOCATION_MAX_INTERVAL ?? 15),
    onlineWindowSec: Number(process.env.ONLINE_WINDOW_SECONDS ?? 90),
  },
  groups: {
    maxPerUser: Number(process.env.MAX_GROUPS_PER_USER ?? 12),
    maxMembers: Number(process.env.MAX_MEMBERS_PER_GROUP ?? 50),
  },
  features: {
    groupChat: true,
    liveLocation: true,
    ipAnalysis: true,
    registration: true,
    // v2.0.0
    batchAnalysis: true,
    geofence: true,
    waypoints: true,
    billing: true,
    adminConsole: true,
    ageGate: true,
    ultraPrecision: true,
    // v3.1.0
    accessQueue: true,
    accessCodeGate: true,
    dailyIpQuota: true,
  },
} as const;

export type PublicSettings = typeof DEFAULT_SETTINGS;

/** Settings stored in the settings table override the defaults key by key. */
export async function loadSettings(
  prismaClient: { setting: { findMany: () => Promise<{ key: string; value: string }[]> } },
): Promise<PublicSettings> {
  try {
    const rows = await prismaClient.setting.findMany();
    if (rows.length === 0) return DEFAULT_SETTINGS;
    const merged = JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as Record<string, unknown>;
    for (const row of rows) {
      try {
        merged[row.key] = JSON.parse(row.value);
      } catch {
        merged[row.key] = row.value;
      }
    }
    return merged as PublicSettings;
  } catch {
    return DEFAULT_SETTINGS;
  }
}
