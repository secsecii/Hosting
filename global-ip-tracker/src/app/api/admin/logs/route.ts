import type { NextRequest } from "next/server";
import { ok } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireAdminAccess } from "@/lib/admin-auth";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

/** GET /api/admin/logs?type=api|error&limit=50 — API usage and error logs. */
export const GET = withApi("/api/admin/logs", async (request: NextRequest) => {
  await requireAdminAccess();
  const url = new URL(request.url);
  const type = url.searchParams.get("type") === "error" ? "error" : "api";
  const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit") ?? 50)));

  if (type === "error") {
    const [logs, total] = await Promise.all([
      prisma.errorLog.findMany({ orderBy: { createdAt: "desc" }, take: limit }),
      prisma.errorLog.count(),
    ]);
    return ok({ type, logs, total });
  }

  const [logs, total] = await Promise.all([
    prisma.apiLog.findMany({
      orderBy: { createdAt: "desc" },
      take: limit,
      select: {
        id: true,
        endpoint: true,
        method: true,
        status: true,
        latencyMs: true,
        ip: true,
        userId: true,
        createdAt: true,
      },
    }),
    prisma.apiLog.count(),
  ]);
  return ok({ type, logs, total });
});
