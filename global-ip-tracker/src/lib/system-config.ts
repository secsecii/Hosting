/**
 * System-wide runtime configuration stored in the `settings` table so an admin
 * can change it without a redeploy. Public read paths (the dashboard banner)
 * never need admin auth; writes always do.
 */

import { prisma } from "@/lib/prisma";

export const ANNOUNCEMENT_KEY = "announcement";
export const RATE_LIMIT_KEY = "rateLimit";
export const MAINTENANCE_KEY = "maintenance";

export interface AnnouncementConfig {
  enabled: boolean;
  message: string;
  tone: "info" | "warning" | "critical";
  updatedAt: string | null;
}

export interface RateLimitConfig {
  windowSec: number;
  analyzePerWindow: number;
  batchPerWindow: number;
  geocodePerWindow: number;
}

export interface MaintenanceConfig {
  enabled: boolean;
  message: string;
}

export const DEFAULT_ANNOUNCEMENT: AnnouncementConfig = {
  enabled: false,
  message: "",
  tone: "info",
  updatedAt: null,
};

export const DEFAULT_RATE_LIMIT: RateLimitConfig = {
  windowSec: 60,
  analyzePerWindow: 20,
  batchPerWindow: 5,
  geocodePerWindow: 30,
};

export const DEFAULT_MAINTENANCE: MaintenanceConfig = {
  enabled: false,
  message: "",
};

async function readSection<T>(key: string, fallback: T): Promise<T> {
  try {
    const row = await prisma.setting.findUnique({ where: { key } });
    if (!row) return fallback;
    const parsed = JSON.parse(row.value) as Partial<T>;
    return { ...fallback, ...parsed };
  } catch {
    return fallback;
  }
}

export async function writeSection(key: string, value: unknown): Promise<void> {
  await prisma.setting.upsert({
    where: { key },
    create: { key, value: JSON.stringify(value) },
    update: { value: JSON.stringify(value) },
  });
}

export async function loadSystemConfig(): Promise<{
  announcement: AnnouncementConfig;
  rateLimit: RateLimitConfig;
  maintenance: MaintenanceConfig;
}> {
  const [announcement, rateLimit, maintenance] = await Promise.all([
    readSection(ANNOUNCEMENT_KEY, DEFAULT_ANNOUNCEMENT),
    readSection(RATE_LIMIT_KEY, DEFAULT_RATE_LIMIT),
    readSection(MAINTENANCE_KEY, DEFAULT_MAINTENANCE),
  ]);
  return { announcement, rateLimit, maintenance };
}

export async function loadAnnouncement(): Promise<AnnouncementConfig> {
  return readSection(ANNOUNCEMENT_KEY, DEFAULT_ANNOUNCEMENT);
}
