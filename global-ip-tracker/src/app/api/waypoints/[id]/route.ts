import type { NextRequest } from "next/server";
import { ApiError, ok, parseJson } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { waypointUpdateSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Context = { params: { id: string } };

async function ownedWaypoint(userId: string, id: string) {
  const waypoint = await prisma.waypoint.findUnique({ where: { id } });
  if (!waypoint) throw new ApiError(404, "웨이포인트를 찾을 수 없습니다.", "WAYPOINT_NOT_FOUND");
  if (waypoint.userId !== userId) throw new ApiError(403, "이 웨이포인트에 접근할 수 없습니다.", "FORBIDDEN");
  return waypoint;
}

/** PATCH /api/waypoints/[id] — rename, move or annotate a bookmark. */
export const PATCH = withApi("/api/waypoints/[id]", async (request: NextRequest, context: Context) => {
  const user = await requireUser();
  await ownedWaypoint(user.id, context.params.id);
  const body = await parseJson(request, waypointUpdateSchema);

  const waypoint = await prisma.waypoint.update({
    where: { id: context.params.id },
    data: {
      ...(body.name ? { name: body.name } : {}),
      ...(typeof body.latitude === "number" ? { latitude: body.latitude } : {}),
      ...(typeof body.longitude === "number" ? { longitude: body.longitude } : {}),
      ...(typeof body.note === "string" ? { note: body.note.length > 0 ? body.note : null } : {}),
    },
  });

  return ok({
    waypoint: {
      ...waypoint,
      createdAt: waypoint.createdAt.toISOString(),
      updatedAt: waypoint.updatedAt.toISOString(),
    },
  });
});

/** DELETE /api/waypoints/[id] */
export const DELETE = withApi("/api/waypoints/[id]", async (_request: NextRequest, context: Context) => {
  const user = await requireUser();
  await ownedWaypoint(user.id, context.params.id);
  await prisma.waypoint.delete({ where: { id: context.params.id } });
  return ok({ deleted: true });
});
