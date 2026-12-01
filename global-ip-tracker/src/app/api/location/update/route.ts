import type { NextRequest } from "next/server";
import { ok, parseJson } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { requireMembership } from "@/lib/groups";
import { locationUpdateSchema } from "@/lib/validation";
import { emitToGroup, REALTIME_EVENTS } from "@/lib/realtime";
import { rateLimit } from "@/lib/rate-limit";
import { ApiError } from "@/lib/api";

export const dynamic = "force-dynamic";

/** POST /api/location/update — push a new position (5–15s cadence from the browser API). */
export const POST = withApi("/api/location/update", async (request: NextRequest) => {
  const user = await requireUser();
  const limit = rateLimit(`loc:${user.id}`, 120, 60_000);
  if (!limit.allowed) throw new ApiError(429, "위치 업데이트가 너무 빠릅니다.", "RATE_LIMITED");

  const body = await parseJson(request, locationUpdateSchema);
  await requireMembership(user.id, body.groupId);

  const location = await prisma.groupLocation.upsert({
    where: { groupId_userId: { groupId: body.groupId, userId: user.id } },
    create: {
      groupId: body.groupId,
      userId: user.id,
      latitude: body.latitude,
      longitude: body.longitude,
      accuracy: body.accuracy ?? null,
      sharing: true,
    },
    update: {
      latitude: body.latitude,
      longitude: body.longitude,
      accuracy: body.accuracy ?? null,
      sharing: true,
    },
  });

  emitToGroup(body.groupId, REALTIME_EVENTS.locationUpdate, {
    groupId: body.groupId,
    userId: user.id,
    nickname: user.nickname,
    latitude: location.latitude,
    longitude: location.longitude,
    accuracy: location.accuracy,
    heading: body.heading ?? null,
    speed: body.speed ?? null,
    sharing: true,
    updatedAt: location.updatedAt,
  });

  return ok({ location });
});
