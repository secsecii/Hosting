import type { NextRequest } from "next/server";
import { ApiError, ok } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireUser } from "@/lib/session";
import { requireMembership, buildMemberViews } from "@/lib/groups";
import { DEFAULT_SETTINGS } from "@/lib/settings";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

type Context = { params: { id: string } };

/** GET /api/location/group/[id] — live positions and sharing state for every member. */
export const GET = withApi("/api/location/group/[id]", async (_request: NextRequest, context: Context) => {
  const user = await requireUser();
  await requireMembership(user.id, context.params.id);

  const members = await buildMemberViews(
    context.params.id,
    user.id,
    DEFAULT_SETTINGS.location.onlineWindowSec,
  );
  const group = await prisma.group.findUnique({
    where: { id: context.params.id },
    select: { id: true, name: true },
  });
  if (!group) throw new ApiError(404, "그룹을 찾을 수 없습니다.", "GROUP_NOT_FOUND");

  return ok({
    groupId: group.id,
    groupName: group.name,
    onlineWindowSec: DEFAULT_SETTINGS.location.onlineWindowSec,
    members,
    sharingCount: members.filter((member) => member.sharing).length,
    updatedAt: new Date().toISOString(),
  });
});
