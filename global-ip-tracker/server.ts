import { createServer } from "node:http";
import { parse as parseCookie } from "node:querystring";
import next from "next";
import { Server as SocketServer, type Socket } from "socket.io";
import { decode } from "@auth/core/jwt";
import { prisma } from "./src/lib/prisma";
import { setIO, setPresence, REALTIME_EVENTS } from "./src/lib/realtime";

const dev = process.env.NODE_ENV !== "production";
const hostname = process.env.HOSTNAME ?? "0.0.0.0";
const port = Number(process.env.PORT ?? 3000);

type SocketUser = {
  id: string;
  email: string;
  nickname: string;
  role: "USER" | "ADMIN";
  image: string | null;
};

const presence = new Map<string, number>();

/** Cookies are parsed by hand so socket auth works before Next boots a request context. */
function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  const parsed = parseCookie(header);
  const value = parsed[name];
  return typeof value === "string" ? value : null;
}

const SESSION_COOKIES = [
  "authjs.session-token",
  "__Secure-authjs.session-token",
  "next-auth.session-token",
  "__Secure-next-auth.session-token",
];

async function resolveUserFromCookie(cookieHeader: string | undefined): Promise<SocketUser | null> {
  const secret = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET;
  const requireSecret = process.env.NODE_ENV === "production";
  if (!secret) {
    // Do not run an unauthenticated realtime channel in production.
    if (requireSecret) {
      // eslint-disable-next-line no-console
      console.error("[socket] AUTH_SECRET is not set — realtime connections are rejected.");
      return null;
    }
    return null;
  }

  for (const name of SESSION_COOKIES) {
    const token = readCookie(cookieHeader, name);
    if (!token) continue;
    const salts = [name, name.replace(/^__Secure-/, "")];
    for (const salt of salts) {
      try {
        const payload = (await decode({ token, secret, salt })) as Record<string, unknown> | null;
        const id = (payload?.id as string | undefined) ?? (payload?.sub as string | undefined);
        if (!id) continue;
        const user = await prisma.user.findUnique({
          where: { id },
          select: { id: true, email: true, nickname: true, role: true, image: true, blocked: true },
        });
        if (!user || user.blocked) return null;
        return {
          id: user.id,
          email: user.email,
          nickname: user.nickname,
          role: user.role,
          image: user.image,
        };
      } catch {
        // wrong salt / expired token — try the next candidate
      }
    }
  }
  return null;
}

async function isMember(userId: string, groupId: string): Promise<boolean> {
  const member = await prisma.groupMember.findUnique({
    where: { groupId_userId: { groupId, userId } },
    select: { id: true },
  });
  return Boolean(member);
}

async function main() {
  const app = next({ dev, hostname, port });
  const handle = app.getRequestHandler();
  await app.prepare();

  const httpServer = createServer((req, res) => {
    handle(req, res);
  });

  const io = new SocketServer(httpServer, {
    path: "/api/socketio",
    serveClient: false,
    cors: { origin: true, credentials: true },
    pingInterval: 20_000,
    pingTimeout: 25_000,
  });

  setIO(io);
  setPresence(presence);

  io.use(async (socket, nextFn) => {
    try {
      const user = await resolveUserFromCookie(socket.handshake.headers.cookie);
      if (!user) return nextFn(new Error("UNAUTHORIZED"));
      socket.data.user = user;
      return nextFn();
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error("[socket] auth failed", error);
      return nextFn(new Error("UNAUTHORIZED"));
    }
  });

  io.on("connection", (socket: Socket) => {
    const user = socket.data.user as SocketUser;
    socket.join(`user:${user.id}`);
    presence.set(user.id, (presence.get(user.id) ?? 0) + 1);
    if (presence.get(user.id) === 1) {
      socket.broadcast.emit(REALTIME_EVENTS.presenceUpdate, { userId: user.id, online: true });
    }

    // eslint-disable-next-line no-console
    console.info(`[socket] ${user.nickname} connected (${socket.id})`);

    socket.on("group:join", async (payload: { groupId?: string }, ack?: (res: unknown) => void) => {
      const groupId = payload?.groupId;
      if (!groupId) return ack?.({ ok: false, error: "groupId required" });
      if (!(await isMember(user.id, groupId))) return ack?.({ ok: false, error: "NOT_A_MEMBER" });
      await socket.join(`group:${groupId}`);
      socket.to(`group:${groupId}`).emit(REALTIME_EVENTS.presenceUpdate, {
        userId: user.id,
        nickname: user.nickname,
        online: true,
        groupId,
      });
      return ack?.({ ok: true, groupId });
    });

    socket.on("group:leave", async (payload: { groupId?: string }, ack?: (res: unknown) => void) => {
      const groupId = payload?.groupId;
      if (!groupId) return ack?.({ ok: false });
      await socket.leave(`group:${groupId}`);
      return ack?.({ ok: true });
    });

    socket.on(
      "chat:message",
      async (
        payload: { groupId?: string; content?: string },
        ack?: (res: unknown) => void,
      ) => {
        const groupId = payload?.groupId;
        const content = (payload?.content ?? "").trim().slice(0, 1000);
        if (!groupId || !content) return ack?.({ ok: false, error: "EMPTY_MESSAGE" });
        if (!(await isMember(user.id, groupId))) return ack?.({ ok: false, error: "NOT_A_MEMBER" });
        try {
          const message = await prisma.message.create({
            data: { groupId, userId: user.id, content, kind: "CHAT" },
          });
          const outbound = {
            id: message.id,
            groupId,
            userId: user.id,
            nickname: user.nickname,
            image: user.image,
            content: message.content,
            kind: "CHAT",
            createdAt: message.createdAt,
          };
          io.to(`group:${groupId}`).emit(REALTIME_EVENTS.chatMessage, outbound);
          return ack?.({ ok: true, message: outbound });
        } catch (error) {
          // eslint-disable-next-line no-console
          console.error("[socket] chat failed", error);
          return ack?.({ ok: false, error: "SEND_FAILED" });
        }
      },
    );

    socket.on("chat:typing", (payload: { groupId?: string; typing?: boolean }) => {
      if (!payload?.groupId) return;
      socket.to(`group:${payload.groupId}`).emit(REALTIME_EVENTS.chatTyping, {
        groupId: payload.groupId,
        userId: user.id,
        nickname: user.nickname,
        typing: Boolean(payload.typing),
      });
    });

    socket.on(
      "location:update",
      async (
        payload: { groupId?: string; latitude?: number; longitude?: number; accuracy?: number },
        ack?: (res: unknown) => void,
      ) => {
        const groupId = payload?.groupId;
        const latitude = Number(payload?.latitude);
        const longitude = Number(payload?.longitude);
        if (!groupId) return ack?.({ ok: false, error: "groupId required" });
        if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
          return ack?.({ ok: false, error: "INVALID_LATITUDE" });
        }
        if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
          return ack?.({ ok: false, error: "INVALID_LONGITUDE" });
        }
        if (!(await isMember(user.id, groupId))) return ack?.({ ok: false, error: "NOT_A_MEMBER" });

        const accuracy = Number.isFinite(Number(payload?.accuracy)) ? Number(payload?.accuracy) : null;
        // Broadcast immediately; persist at most every 3 seconds per member.
        const key = `loc:${user.id}:${groupId}`;
        const lastWrite = Number((socket.data as Record<string, number>)[key] ?? 0);
        const now = Date.now();
        if (now - lastWrite > 3000) {
          (socket.data as Record<string, number>)[key] = now;
          try {
            await prisma.groupLocation.upsert({
              where: { groupId_userId: { groupId, userId: user.id } },
              create: { groupId, userId: user.id, latitude, longitude, accuracy, sharing: true },
              update: { latitude, longitude, accuracy, sharing: true },
            });
          } catch (error) {
            // eslint-disable-next-line no-console
            console.error("[socket] location persist failed", error);
          }
        }

        io.to(`group:${groupId}`).emit(REALTIME_EVENTS.locationUpdate, {
          groupId,
          userId: user.id,
          nickname: user.nickname,
          latitude,
          longitude,
          accuracy,
          sharing: true,
          updatedAt: new Date().toISOString(),
        });
        return ack?.({ ok: true });
      },
    );

    socket.on("location:stop", async (payload: { groupId?: string }, ack?: (res: unknown) => void) => {
      const groupId = payload?.groupId;
      if (!groupId) return ack?.({ ok: false });
      if (!(await isMember(user.id, groupId))) return ack?.({ ok: false, error: "NOT_A_MEMBER" });
      try {
        await prisma.groupLocation.updateMany({
          where: { groupId, userId: user.id },
          data: { sharing: false },
        });
      } catch {
        // ignore — the REST endpoint is authoritative
      }
      io.to(`group:${groupId}`).emit(REALTIME_EVENTS.locationStopped, { groupId, userId: user.id });
      return ack?.({ ok: true });
    });

    socket.on("disconnect", () => {
      const remaining = (presence.get(user.id) ?? 1) - 1;
      if (remaining <= 0) {
        presence.delete(user.id);
        io.emit(REALTIME_EVENTS.presenceUpdate, { userId: user.id, online: false });
      } else {
        presence.set(user.id, remaining);
      }
    });
  });

  httpServer.listen(port, hostname, () => {
    // eslint-disable-next-line no-console
    console.info(`\n  ▸ GLOBAL IP TRACKER ready on http://${hostname === "0.0.0.0" ? "localhost" : hostname}:${port}  (${dev ? "dev" : "production"})\n`);
  });

  const shutdown = async (signal: string) => {
    // eslint-disable-next-line no-console
    console.info(`[server] ${signal} received — closing`);
    io.close();
    httpServer.close(() => void prisma.$disconnect().finally(() => process.exit(0)));
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((error) => {
  // eslint-disable-next-line no-console
  console.error("[server] fatal", error);
  process.exit(1);
});
