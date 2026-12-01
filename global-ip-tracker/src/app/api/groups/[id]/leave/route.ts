import type { NextRequest } from "next/server";
import { ApiError, ok } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { requireMembership } from "@/lib/groups";
import { emitToGroup, REALTIME_EVENTS } from "@/lib/realtime";

export const dynamic = "force-dynamic";

type Context = { params: { id: string } };

/** POST /api/groups/[id]/leave */
export const POST = withApi("/api/groups/[id]/leave", async (_request: NextRequest, context: Context) => {
  const user = await requireUser();
  const membership = await requireMembership(user.id, context.params.id);

  if (membership.role === "OWNER") {
    const others = await prisma.groupMember.count({
      where: { groupId: context.params.id, NOT: { userId: user.id } },
    });
    if (others > 0) {
      throw new ApiError(
        409,
        "소유자는 멤버가 남아 있는 그룹을 떠날 수 없습니다. 먼저 소유권을 이전하거나 그룹을 삭제하세요.",
        "OWNER_CANNOT_LEAVE",
      );
    }
    await prisma.group.delete({ where: { id: context.params.id } });
    return ok({ left: true, deleted: true });
  }

  await prisma.$transaction([
    prisma.groupMember.delete({ where: { id: membership.id } }),
    prisma.groupLocation.deleteMany({ where: { groupId: context.params.id, userId: user.id } }),
  ]);

  const message = await prisma.message.create({
    data: {
      groupId: context.params.id,
      userId: null,
      kind: "SYSTEM",
      content: `${user.nickname}님이 그룹에서 나갔습니다.`,
    },
  });

  emitToGroup(context.params.id, REALTIME_EVENTS.groupLeft, { type: "member:left", userId: user.id });
  emitToGroup(context.params.id, REALTIME_EVENTS.chatMessage, {
    id: message.id,
    groupId: context.params.id,
    userId: null,
    nickname: "SYSTEM",
    content: message.content,
    kind: "SYSTEM",
    createdAt: message.createdAt,
  });

  return ok({ left: true, deleted: false });
});
