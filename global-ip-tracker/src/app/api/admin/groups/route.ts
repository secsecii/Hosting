import type { NextRequest } from "next/server";
import { ok } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireAdminAccess } from "@/lib/admin-auth";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

/** GET /api/admin/groups?q=&page= — group directory with member and message counts. */
export const GET = withApi("/api/admin/groups", async (request: NextRequest) => {
  await requireAdminAccess();
  const url = new URL(request.url);
  const query = (url.searchParams.get("q") ?? "").trim();
  const page = Math.max(1, Number(url.searchParams.get("page") ?? 1));
  const take = 20;

  const where = query ? { name: { contains: query, mode: "insensitive" as const } } : {};

  const [total, groups] = await Promise.all([
    prisma.group.count({ where }),
    prisma.group.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * take,
      take,
      include: {
        owner: { select: { id: true, nickname: true, email: true } },
        _count: { select: { members: true, messages: true } },
        members: { take: 5, include: { user: { select: { nickname: true } } } },
      },
    }),
  ]);

  return ok({
    groups: groups.map((group) => ({
      id: group.id,
      name: group.name,
      description: group.description,
      inviteCode: group.inviteCode,
      owner: group.owner,
      memberCount: group._count.members,
      messageCount: group._count.messages,
      memberPreview: group.members.map((member) => member.user.nickname),
      createdAt: group.createdAt,
    })),
    total,
    page,
    pages: Math.ceil(total / take),
  });
});
