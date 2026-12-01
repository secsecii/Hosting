import type { NextRequest } from "next/server";
import { ok } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireAdminAccess } from "@/lib/admin-auth";
import { prisma } from "@/lib/prisma";
import { socketConnectionCount } from "@/lib/realtime";

export const dynamic = "force-dynamic";

/** GET /api/admin/status — service and server health. */
export const GET = withApi("/api/admin/status", async (_request: NextRequest) => {
  await requireAdminAccess();

  const dbStarted = Date.now();
  let database: { ok: boolean; latencyMs: number; error?: string } = { ok: false, latencyMs: 0 };
  try {
    await prisma.$queryRaw`SELECT 1`;
    database = { ok: true, latencyMs: Date.now() - dbStarted };
  } catch (error) {
    database = { ok: false, latencyMs: Date.now() - dbStarted, error: String(error).slice(0, 200) };
  }

  const memory = process.memoryUsage();
  const uptimeSec = Math.round(process.uptime());

  return ok({
    service: {
      name: "GLOBAL IP TRACKER",
      version: process.env.npm_package_version ?? "1.0.0",
      env: process.env.NODE_ENV ?? "development",
      uptimeSec,
    },
    database,
    realtime: {
      connectedSockets: socketConnectionCount(),
      engine: "socket.io",
      transport: "websocket / polling",
    },
    system: {
      node: process.version,
      platform: process.platform,
      cpuCount: (await import("node:os")).cpus().length,
      memoryUsedMb: Math.round(memory.rss / 1024 / 1024),
      heapUsedMb: Math.round(memory.heapUsed / 1024 / 1024),
    },
    checks: [
      { name: "PostgreSQL", status: database.ok ? "operational" : "degraded", latencyMs: database.latencyMs },
      { name: "Socket.IO", status: "operational", detail: `${socketConnectionCount()} clients` },
      { name: "IP Intelligence", status: "operational", detail: (process.env.IP_PROVIDER_ORDER ?? "ipwhois,ipapi,ipapicom") },
      { name: "Map tiles", status: "operational", detail: "OpenStreetMap / CARTO" },
    ],
    generatedAt: new Date().toISOString(),
  });
});
