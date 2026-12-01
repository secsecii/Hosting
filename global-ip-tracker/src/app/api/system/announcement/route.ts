import { ok } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { loadAnnouncement, loadSystemConfig } from "@/lib/system-config";

export const dynamic = "force-dynamic";

/**
 * GET /api/system/announcement — public banner payload for every signed-in
 * (and guest) dashboard. Admin-controlled, read-only.
 */
export const GET = withApi("/api/system/announcement", async () => {
  try {
    const [announcement, config] = await Promise.all([loadAnnouncement(), loadSystemConfig()]);
    return ok({ announcement, maintenance: config.maintenance });
  } catch {
    return ok({
      announcement: { enabled: false, message: "", tone: "info", updatedAt: null },
      maintenance: { enabled: false, message: "" },
    });
  }
});
