import type { NextRequest } from "next/server";
import { ok, parseJson } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { requireMembership } from "@/lib/groups";
import { locationUpdateSchema } from "@/lib/validation";
import { emitToGroup, REALTIME_EVENTS } from "@/lib/realtime";

export const dynamic = "force-dynamic";

/** POST /api/location/start — begin (or resume) live location sharing in a group. */
export const POST = withApi("/api/location/start", async (request: NextRequest) => {
  const user = await requireUser();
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

  const message = await prisma.message.create({
    data: {
      groupId: body.groupId,
      userId: null,
      kind: "SYSTEM",
      content: `${user.nickname}님이 위치 공유를 시작했습니다.`,
    },
  });

  emitToGroup(body.groupId, REALTIME_EVENTS.locationUpdate, {
    groupId: body.groupId,
    userId: user.id,
    nickname: user.nickname,
    latitude: location.latitude,
    longitude: location.longitude,
    accuracy: location.accuracy,
    sharing: true,
    updatedAt: location.updatedAt,
  });
  emitToGroup(body.groupId, REALTIME_EVENTS.chatMessage, {
    id: message.id,
    groupId: body.groupId,
    userId: null,
    nickname: "SYSTEM",
    content: message.content,
    kind: "SYSTEM",
    createdAt: message.createdAt,
  });

  return ok({ location });
});
