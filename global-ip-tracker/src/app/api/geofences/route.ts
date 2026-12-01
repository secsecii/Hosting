import type { NextRequest } from "next/server";
import { ApiError, ok, parseJson } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { getBillingSnapshot } from "@/lib/billing";
import { planOf } from "@/lib/plans";
import { clampRadius } from "@/lib/geofence";
import { geofenceCreateSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

/**
 * GET /api/geofences — the caller's fences plus the most recent enter/exit events.
 * POST /api/geofences — create a fence (10–1000 m radius), plan limit enforced.
 */
export const GET = withApi("/api/geofences", async () => {
  const user = await requireUser();
  const snapshot = await getBillingSnapshot(user.id);
  const plan = planOf(snapshot.plan);

  const [fences, events] = await Promise.all([
    prisma.geofence.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: "desc" },
      include: { _count: { select: { events: true } } },
    }),
    prisma.geofenceEvent.findMany({
      where: { userId: user.id },
      orderBy: { occurredAt: "desc" },
      take: 60,
      include: { geofence: { select: { name: true } } },
    }),
  ]);

  return ok({
    fences: fences.map((fence) => ({
      ...fence,
      createdAt: fence.createdAt.toISOString(),
      updatedAt: fence.updatedAt.toISOString(),
    })),
    events: events.map((event) => ({
      id: event.id,
      geofenceId: event.geofenceId,
      fenceName: event.geofence.name,
      type: event.type,
      latitude: event.latitude,
      longitude: event.longitude,
      distanceM: event.distanceM,
      accuracy: event.accuracy,
      source: event.source,
      occurredAt: event.occurredAt.toISOString(),
    })),
    limits: {
      plan: plan.id,
      geofenceLimit: plan.geofenceLimit,
    },
  });
});

export const POST = withApi("/api/geofences", async (request: NextRequest) => {
  const user = await requireUser();
  const body = await parseJson(request, geofenceCreateSchema);

  const snapshot = await getBillingSnapshot(user.id);
  const plan = planOf(snapshot.plan);
  const count = await prisma.geofence.count({ where: { userId: user.id } });
  if (plan.geofenceLimit !== 0 && count >= plan.geofenceLimit) {
    throw new ApiError(
      402,
      `${plan.name} 플랜은 지오펜스를 최대 ${plan.geofenceLimit}개까지 저장할 수 있습니다. 기존 지오펜스를 삭제하거나 플랜을 업그레이드하세요.`,
      "GEOFENCE_LIMIT",
      { limit: plan.geofenceLimit, count },
    );
  }

  const fence = await prisma.geofence.create({
    data: {
      userId: user.id,
      name: body.name,
      latitude: body.latitude,
      longitude: body.longitude,
      radiusM: clampRadius(body.radiusM),
      color: body.color ?? "#22d3ee",
      active: body.active ?? true,
    },
  });

  return ok(
    {
      fence: {
        ...fence,
        createdAt: fence.createdAt.toISOString(),
        updatedAt: fence.updatedAt.toISOString(),
      },
      limit: plan.geofenceLimit,
      count: count + 1,
    },
    { status: 201 },
  );
});
