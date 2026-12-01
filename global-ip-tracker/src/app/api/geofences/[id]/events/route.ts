import type { NextRequest } from "next/server";
import { ApiError, ok, parseJson } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { haversineMeters } from "@/lib/geo";
import { geofenceEventSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Context = { params: { id: string } };

/**
 * GET  /api/geofences/[id]/events — enter/exit history for one fence (newest first).
 * POST /api/geofences/[id]/events — record an event produced by the client-side
 *      evaluator. The distance is recomputed server-side so the log cannot claim a
 *      position that does not match the coordinates.
 */
export const GET = withApi("/api/geofences/[id]/events", async (request: NextRequest, context: Context) => {
  const user = await requireUser();
  const fence = await prisma.geofence.findUnique({
    where: { id: context.params.id },
    select: { id: true, userId: true, name: true },
  });
  if (!fence) throw new ApiError(404, "지오펜스를 찾을 수 없습니다.", "GEOFENCE_NOT_FOUND");
  if (fence.userId !== user.id) throw new ApiError(403, "이 지오펜스에 접근할 수 없습니다.", "FORBIDDEN");

  const url = new URL(request.url);
  const take = Math.min(200, Math.max(1, Number(url.searchParams.get("limit") ?? 60)));

  const events = await prisma.geofenceEvent.findMany({
    where: { geofenceId: fence.id },
    orderBy: { occurredAt: "desc" },
    take,
  });

  return ok({
    fence: { id: fence.id, name: fence.name },
    events: events.map((event) => ({
      id: event.id,
      geofenceId: event.geofenceId,
      fenceName: fence.name,
      type: event.type,
      latitude: event.latitude,
      longitude: event.longitude,
      distanceM: event.distanceM,
      accuracy: event.accuracy,
      source: event.source,
      occurredAt: event.occurredAt.toISOString(),
    })),
  });
});

export const POST = withApi("/api/geofences/[id]/events", async (request: NextRequest, context: Context) => {
  const user = await requireUser();
  const fence = await prisma.geofence.findUnique({ where: { id: context.params.id } });
  if (!fence) throw new ApiError(404, "지오펜스를 찾을 수 없습니다.", "GEOFENCE_NOT_FOUND");
  if (fence.userId !== user.id) throw new ApiError(403, "이 지오펜스에 접근할 수 없습니다.", "FORBIDDEN");

  const body = await parseJson(request, geofenceEventSchema);
  const distanceM = haversineMeters(
    { latitude: fence.latitude, longitude: fence.longitude },
    { latitude: body.latitude, longitude: body.longitude },
  );
  const consistent =
    body.type === "ENTER"
      ? distanceM <= fence.radiusM + Math.max(5, (body.accuracy ?? 10) * 0.5)
      : distanceM >= fence.radiusM - Math.max(5, (body.accuracy ?? 10) * 0.5);
  if (!consistent) {
    throw new ApiError(
      422,
      "이벤트 좌표가 지오펜스 경계와 일치하지 않습니다. 클라이언트 계산을 확인하세요.",
      "INCONSISTENT_EVENT",
      { distanceM: Math.round(distanceM), radiusM: fence.radiusM, type: body.type },
    );
  }

  const event = await prisma.geofenceEvent.create({
    data: {
      geofenceId: fence.id,
      userId: user.id,
      type: body.type,
      latitude: body.latitude,
      longitude: body.longitude,
      distanceM,
      accuracy: body.accuracy ?? null,
      source: body.source ?? "GPS",
      ...(body.occurredAt ? { occurredAt: new Date(body.occurredAt) } : {}),
    },
  });

  return ok(
    {
      event: {
        id: event.id,
        geofenceId: event.geofenceId,
        fenceName: fence.name,
        type: event.type,
        latitude: event.latitude,
        longitude: event.longitude,
        distanceM: event.distanceM,
        accuracy: event.accuracy,
        source: event.source,
        occurredAt: event.occurredAt.toISOString(),
      },
    },
    { status: 201 },
  );
});
