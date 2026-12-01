import type { NextRequest } from "next/server";
import { ApiError, ok, parseJson } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireUser } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { requireMembership } from "@/lib/groups";
import { messageSchema } from "@/lib/validation";
import { emitToGroup, REALTIME_EVENTS } from "@/lib/realtime";

export const dynamic = "force-dynamic";

type Context = { params: { id: string } };

/** GET /api/groups/[id]/messages?before=&take= — chat history (REST fallback when sockets are off). */
export const GET = withApi("/api/groups/[id]/messages", async (request: NextRequest, context: Context) => {
  const user = await requireUser();
  await requireMembership(user.id, context.params.id);
  const url = new URL(request.url);
  const take = Math.min(100, Math.max(1, Number(url.searchParams.get("take") ?? 50)));
  const before = url.searchParams.get("before");

  const messages = await prisma.message.findMany({
    where: {
      groupId: context.params.id,
      ...(before ? { createdAt: { lt: new Date(before) } } : {}),
    },
    include: { user: { select: { id: true, nickname: true, image: true } } },
    orderBy: { createdAt: "desc" },
    take,
  });

  return ok({
    messages: messages.reverse().map((message) => ({
      id: message.id,
      groupId: message.groupId,
      userId: message.userId,
      nickname: message.user?.nickname ?? "SYSTEM",
      image: message.user?.image ?? null,
      content: message.content,
      kind: message.kind,
      createdAt: message.createdAt,
    })),
  });
});

/** POST /api/groups/[id]/messages — send a chat message over HTTP. */
export const POST = withApi("/api/groups/[id]/messages", async (request: NextRequest, context: Context) => {
  const user = await requireUser();
  await requireMembership(user.id, context.params.id);
  const body = await parseJson(request, messageSchema);

  const message = await prisma.message.create({
    data: { groupId: context.params.id, userId: user.id, content: body.content, kind: "CHAT" },
  });

  const payload = {
    id: message.id,
    groupId: message.groupId,
    userId: user.id,
    nickname: user.nickname,
    image: user.image,
    content: message.content,
    kind: message.kind,
    createdAt: message.createdAt,
  };
  emitToGroup(context.params.id, REALTIME_EVENTS.chatMessage, payload);
  return ok({ message: payload }, { status: 201 });
});
