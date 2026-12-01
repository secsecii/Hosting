import type { NextRequest } from "next/server";
import { ok } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireAdminAccess } from "@/lib/admin-auth";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/audit-logs?action=&q=&limit=&page=
 * Read-only view of every admin-side mutation (plan, role, credits, suspension,
 * deletion). Rows are written by `writeAuditLog` and never modified.
 */
export const GET = withApi("/api/admin/audit-logs", async (request: NextRequest) => {
  await requireAdminAccess();
  const url = new URL(request.url);
  const action = (url.searchParams.get("action") ?? "").trim();
  const query = (url.searchParams.get("q") ?? "").trim();
  const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit") ?? 60)));
  const page = Math.max(1, Number(url.searchParams.get("page") ?? 1));

  const where: Prisma.AdminAuditLogWhereInput = {
    ...(action ? { action: { contains: action, mode: "insensitive" } } : {}),
    ...(query
      ? {
          OR: [
            { actorEmail: { contains: query, mode: "insensitive" } },
            { targetLabel: { contains: query, mode: "insensitive" } },
            { note: { contains: query, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const [total, logs] = await Promise.all([
    prisma.adminAuditLog.count({ where }),
    prisma.adminAuditLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);

  return ok({
    logs: logs.map((log) => ({ ...log, createdAt: log.createdAt.toISOString() })),
    total,
    page,
    pages: Math.max(1, Math.ceil(total / limit)),
    actions: [
      "USER_PLAN",
      "USER_ROLE",
      "USER_CREDITS",
      "USER_DAILYLIMIT",
      "USER_ISSUSPENDED",
      "USER_BLOCKED",
      "USER_EMAILVERIFIED",
      "USER_DELETED",
      "CREDITS_BULK_GRANT",
    ],
  });
});
