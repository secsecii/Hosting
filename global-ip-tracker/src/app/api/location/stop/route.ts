import type { NextRequest } from "next/server";
import { ok, parseJson } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { requireMembership } from "@/lib/groups";
import { locationStopSchema } from "@/lib/validation";
import { emitToGroup, REALTIME_EVENTS } from "@/lib/realtime";

export const dynamic = "force-dynamic";

/** POST /api/location/stop — stop sharing; the last known point stays on record. */
export const POST = withApi("/api/location/stop", async (request: NextRequest) => {
  const user = await requireUser();
  const body = await parseJson(request, locationStopSchema);
  await requireMembership(user.id, body.groupId);

  await prisma.groupLocation.updateMany({
    where: { groupId: body.groupId, userId: user.id },
    data: { sharing: false },
  });

  const message = await prisma.message.create({
    data: {
      groupId: body.groupId,
      userId: null,
      kind: "SYSTEM",
      content: `${user.nickname}님이 위치 공유를 중지했습니다.`,
    },
  });

  emitToGroup(body.groupId, REALTIME_EVENTS.locationStopped, { groupId: body.groupId, userId: user.id });
  emitToGroup(body.groupId, REALTIME_EVENTS.chatMessage, {
    id: message.id,
    groupId: body.groupId,
    userId: null,
    nickname: "SYSTEM",
    content: message.content,
    kind: "SYSTEM",
    createdAt: message.createdAt,
  });

  return ok({ stopped: true });
});
