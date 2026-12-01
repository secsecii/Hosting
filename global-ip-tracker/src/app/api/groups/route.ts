import type { NextRequest } from "next/server";
import { ApiError, ok, parseJson } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { groupCreateSchema } from "@/lib/validation";
import { generateInviteCode } from "@/lib/utils";
import { DEFAULT_SETTINGS } from "@/lib/settings";

export const dynamic = "force-dynamic";

/** GET /api/groups?q= — groups I belong to, optionally filtered by name. */
export const GET = withApi("/api/groups", async (request: NextRequest) => {
  const user = await requireUser();
  const query = (new URL(request.url).searchParams.get("q") ?? "").trim();

  const groups = await prisma.group.findMany({
    where: {
      members: { some: { userId: user.id } },
      ...(query ? { name: { contains: query, mode: "insensitive" } } : {}),
    },
    include: {
      _count: { select: { members: true, messages: true } },
      owner: { select: { id: true, nickname: true } },
      members: { where: { userId: user.id }, select: { role: true } },
    },
    orderBy: { updatedAt: "desc" },
    take: 60,
  });

  return ok({
    groups: groups.map((group) => ({
      id: group.id,
      name: group.name,
      description: group.description,
      inviteCode: group.inviteCode,
      ownerId: group.ownerId,
      ownerNickname: group.owner.nickname,
      myRole: group.members[0]?.role ?? "MEMBER",
      memberCount: group._count.members,
      messageCount: group._count.messages,
      createdAt: group.createdAt,
      updatedAt: group.updatedAt,
    })),
    count: groups.length,
  });
});

/** POST /api/groups — create a group, owner membership and a unique invite code. */
export const POST = withApi("/api/groups", async (request: NextRequest) => {
  const user = await requireUser();
  const body = await parseJson(request, groupCreateSchema);

  const ownedCount = await prisma.group.count({ where: { ownerId: user.id } });
  if (ownedCount >= DEFAULT_SETTINGS.groups.maxPerUser) {
    throw new ApiError(
      409,
      `그룹은 최대 ${DEFAULT_SETTINGS.groups.maxPerUser}개까지 만들 수 있습니다.`,
      "GROUP_LIMIT",
    );
  }

  // Retry a few times in the unlikely event of an invite-code collision.
  let inviteCode = generateInviteCode();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const exists = await prisma.group.findUnique({ where: { inviteCode }, select: { id: true } });
    if (!exists) break;
    inviteCode = generateInviteCode();
  }

  const group = await prisma.group.create({
    data: {
      name: body.name,
      description: body.description || null,
      inviteCode,
      ownerId: user.id,
      members: { create: { userId: user.id, role: "OWNER" } },
    },
    include: { _count: { select: { members: true } } },
  });

  await prisma.message.create({
    data: {
      groupId: group.id,
      userId: null,
      kind: "SYSTEM",
      content: `${user.nickname}님이 그룹을 만들었습니다.`,
    },
  });

  return ok(
    {
      group: {
        id: group.id,
        name: group.name,
        description: group.description,
        inviteCode: group.inviteCode,
        ownerId: group.ownerId,
        memberCount: group._count.members,
        createdAt: group.createdAt,
      },
    },
    { status: 201 },
  );
});
