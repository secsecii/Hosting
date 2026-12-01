import type { NextRequest } from "next/server";
import { ApiError, ok, parseJson } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { getBillingSnapshot } from "@/lib/billing";
import { planOf } from "@/lib/plans";
import { waypointCreateSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

/** GET /api/waypoints — saved bookmarks (newest first). */
export const GET = withApi("/api/waypoints", async () => {
  const user = await requireUser();
  const [waypoints, snapshot] = await Promise.all([
    prisma.waypoint.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 200 }),
    getBillingSnapshot(user.id),
  ]);
  const plan = planOf(snapshot.plan);

  return ok({
    waypoints: waypoints.map((waypoint) => ({
      ...waypoint,
      createdAt: waypoint.createdAt.toISOString(),
      updatedAt: waypoint.updatedAt.toISOString(),
    })),
    limit: plan.waypointLimit,
    count: waypoints.length,
  });
});

/** POST /api/waypoints — bookmark the current GPS fix, an analysed IP or a manual point. */
export const POST = withApi("/api/waypoints", async (request: NextRequest) => {
  const user = await requireUser();
  const body = await parseJson(request, waypointCreateSchema);

  const snapshot = await getBillingSnapshot(user.id);
  const plan = planOf(snapshot.plan);
  const count = await prisma.waypoint.count({ where: { userId: user.id } });
  if (plan.waypointLimit !== 0 && count >= plan.waypointLimit) {
    throw new ApiError(
      402,
      `${plan.name} 플랜은 웨이포인트를 최대 ${plan.waypointLimit}개까지 저장할 수 있습니다. 플랜을 업그레이드하면 더 많이 저장할 수 있습니다.`,
      "WAYPOINT_LIMIT",
      { limit: plan.waypointLimit, count },
    );
  }

  const waypoint = await prisma.waypoint.create({
    data: {
      userId: user.id,
      name: body.name,
      latitude: body.latitude,
      longitude: body.longitude,
      accuracy: body.accuracy ?? null,
      source: body.source ?? "GPS",
      note: body.note && body.note.length > 0 ? body.note : null,
    },
  });

  return ok(
    {
      waypoint: {
        ...waypoint,
        createdAt: waypoint.createdAt.toISOString(),
        updatedAt: waypoint.updatedAt.toISOString(),
      },
      limit: plan.waypointLimit,
      count: count + 1,
    },
    { status: 201 },
  );
});
