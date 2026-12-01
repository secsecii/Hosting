import type { Server as SocketServer } from "socket.io";

/**
 * Socket.IO lives on the custom Node server (server.ts), while API route handlers
 * run inside Next. A global handle lets route handlers push realtime events.
 */
const globalForIo = globalThis as unknown as {
  __gipIO?: SocketServer;
  __gipConnected?: Map<string, number>;
};

export function setIO(io: SocketServer) {
  globalForIo.__gipIO = io;
}

export function getIO(): SocketServer | null {
  return globalForIo.__gipIO ?? null;
}

export function setPresence(map: Map<string, number>) {
  globalForIo.__gipConnected = map;
}

export function emitToGroup(groupId: string, event: string, payload: unknown) {
  getIO()?.to(`group:${groupId}`).emit(event, payload);
}

export function emitToUser(userId: string, event: string, payload: unknown) {
  getIO()?.to(`user:${userId}`).emit(event, payload);
}

export function isUserOnline(userId: string): boolean {
  return (globalForIo.__gipConnected?.get(userId) ?? 0) > 0;
}

export function onlineUserIds(): string[] {
  const map = globalForIo.__gipConnected;
  if (!map) return [];
  return [...map.entries()].filter(([, count]) => count > 0).map(([id]) => id);
}

export function socketConnectionCount(): number {
  return getIO()?.engine?.clientsCount ?? 0;
}

export const REALTIME_EVENTS = {
  chatMessage: "chat:message",
  chatSystem: "chat:system",
  chatTyping: "chat:typing",
  locationUpdate: "location:update",
  locationStopped: "location:stopped",
  presenceUpdate: "presence:update",
  groupJoined: "group:joined",
  groupLeft: "group:left",
} as const;
