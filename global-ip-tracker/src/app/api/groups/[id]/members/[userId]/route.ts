import type { NextRequest } from "next/server";
import { ApiError, ok, parseJson } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { requireMembership } from "@/lib/groups";
import { emitToGroup, REALTIME_EVENTS } from "@/lib/realtime";
import { z } from "zod";

export const dynamic = "force-dynamic";

type Context = { params: { id: string; userId: string } };

const patchSchema = z.object({
  role: z.enum(["ADMIN", "MEMBER"]),
});

/** PATCH /api/groups/[id]/members/[userId] — promote/demote a member (owner only). */
export const PATCH = withApi("/api/groups/[id]/members/[userId]", async (request: NextRequest, context: Context) => {
  const user = await requireUser();
  const membership = await requireMembership(user.id, context.params.id);
  if (membership.role !== "OWNER") {
    throw new ApiError(403, "그룹 소유자만 권한을 변경할 수 있습니다.", "FORBIDDEN");
  }
  if (context.params.userId === user.id) {
    throw new ApiError(400, "자신의 권한은 변경할 수 없습니다.", "SELF_ROLE_CHANGE");
  }
  const body = await parseJson(request, patchSchema);
  const target = await prisma.groupMember.findUnique({
    where: { groupId_userId: { groupId: context.params.id, userId: context.params.userId } },
  });
  if (!target) throw new ApiError(404, "해당 멤버를 찾을 수 없습니다.", "MEMBER_NOT_FOUND");

  const updated = await prisma.groupMember.update({
    where: { id: target.id },
    data: { role: body.role },
  });
  emitToGroup(context.params.id, REALTIME_EVENTS.groupJoined, {
    type: "member:role",
    userId: updated.userId,
    role: updated.role,
  });
  return ok({ member: { userId: updated.userId, role: updated.role } });
});

/** DELETE /api/groups/[id]/members/[userId] — remove a member (owner/admin). */
export const DELETE = withApi("/api/groups/[id]/members/[userId]", async (_request: NextRequest, context: Context) => {
  const user = await requireUser();
  const membership = await requireMembership(user.id, context.params.id);
  if (membership.role !== "OWNER" && membership.role !== "ADMIN") {
    throw new ApiError(403, "멤버를 내보낼 권한이 없습니다.", "FORBIDDEN");
  }
  if (context.params.userId === user.id) {
    throw new ApiError(400, "자신은 내보낼 수 없습니다. '나가기'를 사용하세요.", "SELF_KICK");
  }
  const target = await prisma.groupMember.findUnique({
    where: { groupId_userId: { groupId: context.params.id, userId: context.params.userId } },
    include: { user: { select: { nickname: true } } },
  });
  if (!target) throw new ApiError(404, "해당 멤버를 찾을 수 없습니다.", "MEMBER_NOT_FOUND");
  if (target.role === "OWNER") throw new ApiError(403, "소유자는 내보낼 수 없습니다.", "CANNOT_KICK_OWNER");

  await prisma.$transaction([
    prisma.groupMember.delete({ where: { id: target.id } }),
    prisma.groupLocation.deleteMany({ where: { groupId: context.params.id, userId: context.params.userId } }),
  ]);

  const message = await prisma.message.create({
    data: {
      groupId: context.params.id,
      userId: null,
      kind: "SYSTEM",
      content: `${target.user.nickname}님이 그룹에서 내보내졌습니다.`,
    },
  });
  emitToGroup(context.params.id, REALTIME_EVENTS.groupLeft, {
    type: "member:kicked",
    userId: context.params.userId,
  });
  emitToGroup(context.params.id, REALTIME_EVENTS.chatMessage, {
    id: message.id,
    groupId: context.params.id,
    userId: null,
    nickname: "SYSTEM",
    content: message.content,
    kind: "SYSTEM",
    createdAt: message.createdAt,
  });

  return ok({ removed: true });
});
