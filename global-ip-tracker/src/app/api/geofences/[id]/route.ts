import type { NextRequest } from "next/server";
import { ApiError, ok, parseJson } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { clampRadius } from "@/lib/geofence";
import { geofenceUpdateSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Context = { params: { id: string } };

async function ownedFence(userId: string, id: string) {
  const fence = await prisma.geofence.findUnique({ where: { id } });
  if (!fence) throw new ApiError(404, "지오펜스를 찾을 수 없습니다.", "GEOFENCE_NOT_FOUND");
  if (fence.userId !== userId) throw new ApiError(403, "이 지오펜스에 접근할 수 없습니다.", "FORBIDDEN");
  return fence;
}

/** PATCH /api/geofences/[id] — rename, move, resize or (de)activate a fence. */
export const PATCH = withApi("/api/geofences/[id]", async (request: NextRequest, context: Context) => {
  const user = await requireUser();
  await ownedFence(user.id, context.params.id);
  const body = await parseJson(request, geofenceUpdateSchema);

  const fence = await prisma.geofence.update({
    where: { id: context.params.id },
    data: {
      ...(body.name ? { name: body.name } : {}),
      ...(typeof body.latitude === "number" ? { latitude: body.latitude } : {}),
      ...(typeof body.longitude === "number" ? { longitude: body.longitude } : {}),
      ...(typeof body.radiusM === "number" ? { radiusM: clampRadius(body.radiusM) } : {}),
      ...(body.color ? { color: body.color } : {}),
      ...(typeof body.active === "boolean" ? { active: body.active } : {}),
    },
  });

  return ok({
    fence: { ...fence, createdAt: fence.createdAt.toISOString(), updatedAt: fence.updatedAt.toISOString() },
  });
});

/** DELETE /api/geofences/[id] — removes the fence and its event history. */
export const DELETE = withApi("/api/geofences/[id]", async (_request: NextRequest, context: Context) => {
  const user = await requireUser();
  await ownedFence(user.id, context.params.id);
  await prisma.geofence.delete({ where: { id: context.params.id } });
  return ok({ deleted: true });
});
