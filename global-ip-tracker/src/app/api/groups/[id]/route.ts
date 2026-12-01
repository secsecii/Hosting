import type { NextRequest } from "next/server";
import { ApiError, ok, parseJson } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { buildMemberViews, requireMembership } from "@/lib/groups";
import { DEFAULT_SETTINGS } from "@/lib/settings";
import { inviteLink } from "@/lib/utils";
import { z } from "zod";
import { emitToGroup, REALTIME_EVENTS } from "@/lib/realtime";

export const dynamic = "force-dynamic";

type Context = { params: { id: string } };

export const GET = withApi("/api/groups/[id]", async (request: NextRequest, context: Context) => {
  const user = await requireUser();
  const membership = await requireMembership(user.id, context.params.id);
  const group = await prisma.group.findUnique({
    where: { id: context.params.id },
    include: { _count: { select: { members: true, messages: true } } },
  });
  if (!group) throw new ApiError(404, "그룹을 찾을 수 없습니다.", "GROUP_NOT_FOUND");

  const members = await buildMemberViews(group.id, user.id, DEFAULT_SETTINGS.location.onlineWindowSec);
  const messages = await prisma.message.findMany({
    where: { groupId: group.id },
    include: { user: { select: { id: true, nickname: true, image: true } } },
    orderBy: { createdAt: "desc" },
    take: 50,
  });

  return ok({
    group: {
      id: group.id,
      name: group.name,
      description: group.description,
      ownerId: group.ownerId,
      inviteCode: group.inviteCode,
      inviteUrl: inviteLink(group.inviteCode),
      createdAt: group.createdAt,
      memberCount: group._count.members,
    },
    myRole: membership.role,
    members,
    messages: messages.reverse(),
  });
});

const patchSchema = z.object({
  name: z.string().trim().min(2).max(40).optional(),
  description: z.string().trim().max(160).optional(),
});

export const PATCH = withApi("/api/groups/[id]", async (request: NextRequest, context: Context) => {
  const user = await requireUser();
  const membership = await requireMembership(user.id, context.params.id);
  if (membership.role !== "OWNER" && membership.role !== "ADMIN") {
    throw new ApiError(403, "그룹 정보를 수정할 권한이 없습니다.", "FORBIDDEN");
  }
  const body = await parseJson(request, patchSchema);
  const updated = await prisma.group.update({
    where: { id: context.params.id },
    data: {
      ...(body.name ? { name: body.name } : {}),
      ...(typeof body.description === "string" ? { description: body.description || null } : {}),
    },
  });
  emitToGroup(updated.id, REALTIME_EVENTS.groupJoined, { type: "group:updated", group: updated });
  return ok({ group: updated });
});

export const DELETE = withApi("/api/groups/[id]", async (_request: NextRequest, context: Context) => {
  const user = await requireUser();
  const membership = await requireMembership(user.id, context.params.id);
  if (membership.role !== "OWNER") {
    throw new ApiError(403, "그룹은 소유자만 삭제할 수 있습니다.", "FORBIDDEN");
  }
  emitToGroup(context.params.id, REALTIME_EVENTS.groupLeft, { type: "group:deleted", groupId: context.params.id });
  await prisma.group.delete({ where: { id: context.params.id } });
  return ok({ deleted: true });
});
