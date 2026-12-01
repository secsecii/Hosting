import type { NextRequest } from "next/server";
import { ApiError, ok } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { requireMembership } from "@/lib/groups";
import { generateInviteCode, inviteLink } from "@/lib/utils";

export const dynamic = "force-dynamic";

type Context = { params: { id: string } };

/** GET /api/groups/[id]/invite — current invite code and shareable link. */
export const GET = withApi("/api/groups/[id]/invite", async (_request: NextRequest, context: Context) => {
  const user = await requireUser();
  await requireMembership(user.id, context.params.id);
  const group = await prisma.group.findUnique({
    where: { id: context.params.id },
    select: { id: true, name: true, inviteCode: true },
  });
  if (!group) throw new ApiError(404, "그룹을 찾을 수 없습니다.", "GROUP_NOT_FOUND");
  return ok({
    inviteCode: group.inviteCode,
    inviteUrl: inviteLink(group.inviteCode),
    shareText: `[GLOBAL IP TRACKER] '${group.name}' 그룹에 초대합니다. 초대 코드: ${group.inviteCode} / ${inviteLink(group.inviteCode)}`,
  });
});

/** POST /api/groups/[id]/invite — rotate the invite code and invalidate the old one. */
export const POST = withApi("/api/groups/[id]/invite", async (_request: NextRequest, context: Context) => {
  const user = await requireUser();
  const membership = await requireMembership(user.id, context.params.id);
  if (membership.role !== "OWNER" && membership.role !== "ADMIN") {
    throw new ApiError(403, "초대 코드를 재발급할 권한이 없습니다.", "FORBIDDEN");
  }

  let inviteCode = generateInviteCode();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const exists = await prisma.group.findUnique({ where: { inviteCode }, select: { id: true } });
    if (!exists) break;
    inviteCode = generateInviteCode();
  }

  const group = await prisma.group.update({
    where: { id: context.params.id },
    data: { inviteCode },
    select: { id: true, name: true, inviteCode: true },
  });

  return ok({
    inviteCode: group.inviteCode,
    inviteUrl: inviteLink(group.inviteCode),
    shareText: `[GLOBAL IP TRACKER] '${group.name}' 그룹에 초대합니다. 초대 코드: ${group.inviteCode} / ${inviteLink(group.inviteCode)}`,
    rotated: true,
  });
});
