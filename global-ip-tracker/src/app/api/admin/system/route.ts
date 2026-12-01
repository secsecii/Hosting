import type { NextRequest } from "next/server";
import { ok, parseJson } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireAdminAccess } from "@/lib/admin-auth";
import { adminSystemSchema } from "@/lib/validation";
import {
  ANNOUNCEMENT_KEY,
  MAINTENANCE_KEY,
  RATE_LIMIT_KEY,
  loadSystemConfig,
  writeSection,
} from "@/lib/system-config";
import { auditIp, writeAuditLog } from "@/lib/audit";
import { DEFAULT_SETTINGS } from "@/lib/settings";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/system — announcement, rate-limit and maintenance config.
 * PUT /api/admin/system — partial update; every change is audited.
 */
export const GET = withApi("/api/admin/system", async () => {
  await requireAdminAccess();
  const config = await loadSystemConfig();
  return ok({ ...config, version: DEFAULT_SETTINGS.version });
});

export const PUT = withApi("/api/admin/system", async (request: NextRequest) => {
  const admin = await requireAdminAccess();
  const body = await parseJson(request, adminSystemSchema);
  const before = await loadSystemConfig();

  if (body.announcement) {
    await writeSection(ANNOUNCEMENT_KEY, {
      ...body.announcement,
      updatedAt: new Date().toISOString(),
    });
  }
  if (body.rateLimit) await writeSection(RATE_LIMIT_KEY, body.rateLimit);
  if (body.maintenance) await writeSection(MAINTENANCE_KEY, body.maintenance);

  await writeAuditLog(admin, {
    action: "SYSTEM_CONFIG_UPDATE",
    targetType: "SYSTEM",
    targetId: null,
    targetLabel: "announcement / rateLimit / maintenance",
    before,
    after: { announcement: body.announcement, rateLimit: body.rateLimit, maintenance: body.maintenance },
    note: "시스템 설정 변경",
    ip: auditIp(request.headers),
  });

  const config = await loadSystemConfig();
  return ok({ ...config, version: DEFAULT_SETTINGS.version, message: "시스템 설정을 저장했습니다." });
});
