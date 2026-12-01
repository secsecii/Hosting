import type { NextRequest } from "next/server";
import { ok } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { prisma } from "@/lib/prisma";
import { loadSettings } from "@/lib/settings";
import { auth } from "@/lib/auth";

export const dynamic = "force-dynamic";

/** GET /api/settings — public runtime configuration for the client. */
export const GET = withApi("/api/settings", async (_request: NextRequest) => {
  const settings = await loadSettings(prisma);
  const session = await auth();
  return ok({
    ...settings,
    user: session?.user
      ? {
          id: session.user.id,
          nickname: session.user.nickname,
          role: session.user.role,
          image: session.user.image ?? null,
        }
      : null,
    serverTime: new Date().toISOString(),
  });
});
