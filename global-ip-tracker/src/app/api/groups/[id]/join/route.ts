import type { NextRequest } from "next/server";
import { ApiError, ok, parseJson } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { groupJoinSchema } from "@/lib/validation";
import { normalizeInviteCode } from "@/lib/utils";
import { DEFAULT_SETTINGS } from "@/lib/settings";
import { emitToGroup, REALTIME_EVENTS } from "@/lib/realtime";
import { buildMemberViews } from "@/lib/groups";

export const dynamic = "force-dynamic";

type Context = { params: { id: string } };

/** POST /api/groups/[id]/join — join with the group's invite code. */
export const POST = withApi("/api/groups/[id]/join", async (request: NextRequest, context: Context) => {
  const user = await requireUser();
  const body = await parseJson(request, groupJoinSchema);
  const code = normalizeInviteCode(body.inviteCode);

  const group = await prisma.group.findUnique({
    where: { id: context.params.id },
    include: { _count: { select: { members: true } } },
  });
  if (!group) throw new ApiError(404, "그룹을 찾을 수 없습니다.", "GROUP_NOT_FOUND");
  if (group.inviteCode.toUpperCase() !== code.toUpperCase()) {
    throw new ApiError(403, "초대 코드가 올바르지 않습니다.", "INVALID_INVITE_CODE");
  }

  const existing = await prisma.groupMember.findUnique({
    where: { groupId_userId: { groupId: group.id, userId: user.id } },
  });
  if (existing) {
    return ok({ joined: false, alreadyMember: true, groupId: group.id, message: "이미 참여 중인 그룹입니다." });
  }
  if (group._count.members >= DEFAULT_SETTINGS.groups.maxMembers) {
    throw new ApiError(409, "그룹 정원이 가득 찼습니다.", "GROUP_FULL");
  }

  await prisma.groupMember.create({ data: { groupId: group.id, userId: user.id, role: "MEMBER" } });
  const systemMessage = await prisma.message.create({
    data: {
      groupId: group.id,
      userId: null,
      kind: "SYSTEM",
      content: `${user.nickname}님이 그룹에 참여했습니다.`,
    },
  });

  emitToGroup(group.id, REALTIME_EVENTS.groupJoined, {
    type: "member:joined",
    userId: user.id,
    nickname: user.nickname,
    message: systemMessage,
  });
  emitToGroup(group.id, REALTIME_EVENTS.chatMessage, {
    id: systemMessage.id,
    groupId: group.id,
    userId: null,
    nickname: "SYSTEM",
    content: systemMessage.content,
    kind: "SYSTEM",
    createdAt: systemMessage.createdAt,
  });

  const members = await buildMemberViews(group.id, user.id, DEFAULT_SETTINGS.location.onlineWindowSec);
  return ok({ joined: true, groupId: group.id, members });
});
