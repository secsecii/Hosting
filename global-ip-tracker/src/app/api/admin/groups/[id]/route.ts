import type { NextRequest } from "next/server";
import { ApiError, ok } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireAdminAccess } from "@/lib/admin-auth";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

type Context = { params: { id: string } };

/** DELETE /api/admin/groups/[id] — force-delete a group (admin only). */
export const DELETE = withApi("/api/admin/groups/[id]", async (_request: NextRequest, context: Context) => {
  await requireAdminAccess();
  const group = await prisma.group.findUnique({ where: { id: context.params.id }, select: { id: true } });
  if (!group) throw new ApiError(404, "그룹을 찾을 수 없습니다.", "GROUP_NOT_FOUND");
  await prisma.group.delete({ where: { id: context.params.id } });
  return ok({ deleted: true });
});
