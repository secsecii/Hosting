import type { NextRequest } from "next/server";
import { ApiError, ok, parseJson } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { joinByCodeSchema } from "@/lib/validation";
import { normalizeInviteCode } from "@/lib/utils";
import { DEFAULT_SETTINGS } from "@/lib/settings";

export const dynamic = "force-dynamic";

/** POST /api/groups/join — join by code alone (used by /join/[code] invite links). */
export const POST = withApi("/api/groups/join", async (request: NextRequest) => {
  const user = await requireUser();
  const body = await parseJson(request, joinByCodeSchema);
  const code = normalizeInviteCode(body.code);

  const group = await prisma.group.findUnique({
    where: { inviteCode: code },
    include: { _count: { select: { members: true } } },
  });
  if (!group) throw new ApiError(404, "초대 코드에 해당하는 그룹을 찾을 수 없습니다.", "GROUP_NOT_FOUND");

  const existing = await prisma.groupMember.findUnique({
    where: { groupId_userId: { groupId: group.id, userId: user.id } },
  });
  if (existing) return ok({ joined: false, alreadyMember: true, groupId: group.id });

  if (group._count.members >= DEFAULT_SETTINGS.groups.maxMembers) {
    throw new ApiError(409, "그룹 정원이 가득 찼습니다.", "GROUP_FULL");
  }

  await prisma.groupMember.create({ data: { groupId: group.id, userId: user.id, role: "MEMBER" } });
  return ok({ joined: true, groupId: group.id, groupName: group.name });
});
