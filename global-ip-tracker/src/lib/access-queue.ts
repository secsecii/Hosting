/**
 * 접속 대기열 (Access Queue) store — v3.1.0.
 *
 * Flow
 *   1. a visitor submits the entry passcode (`SITE_ACCESS_CODE`),
 *   2. they get a ticket and wait on the queue screen,
 *   3. an admin approves (optionally with premium) or rejects the ticket,
 *   4. the visitor's poll sees the decision and receives a signed `gip_approved`
 *      cookie that the middleware accepts in place of `gip_access`.
 *
 * Storage
 *   Production uses the `AccessQueueEntry` table. When PostgreSQL is not
 *   reachable (first-run demo, CI, the smoke test) the same API transparently
 *   falls back to a process-wide in-memory store, so the queue keeps working
 *   instead of returning 500. The fallback is marked in every response as
 *   `storage: "memory"` so nobody mistakes it for durable state.
 */

import { prisma } from "@/lib/prisma";

export type QueueStatus = "PENDING" | "APPROVED" | "REJECTED";

export interface QueueEntry {
  id: string;
  label: string | null;
  ip: string | null;
  userAgent: string | null;
  status: QueueStatus;
  premium: boolean;
  note: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  createdAt: string;
}

export interface QueueSnapshot extends QueueEntry {
  /** 1-based place among the pending tickets; 0 once decided. */
  position: number;
  /** Pending tickets ahead of this one (0 when first in line). */
  ahead: number;
  /** Pending tickets in total. */
  pendingCount: number;
}

export interface QueueSubmitInput {
  label?: string | null;
  ip?: string | null;
  userAgent?: string | null;
}

export type QueueDecision = "approve" | "approve_premium" | "reject";

interface MemoryState {
  entries: Map<string, QueueEntry>;
  /** null = unknown, true = table exists, false = in-memory fallback. */
  dbUsable: boolean | null;
}

const globalForQueue = globalThis as unknown as { gipQueue?: MemoryState };

function memory(): MemoryState {
  if (!globalForQueue.gipQueue) {
    globalForQueue.gipQueue = { entries: new Map(), dbUsable: null };
  }
  return globalForQueue.gipQueue;
}

const TICKET_PREFIX = "GIP-Q-";
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function newTicketId(): string {
  const bytes = new Uint8Array(6);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256);
  }
  let id = "";
  for (const byte of bytes) id += ALPHABET[byte % ALPHABET.length];
  return `${TICKET_PREFIX}${id}`;
}

function trimOrNull(value: string | null | undefined, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed.slice(0, max);
}

function toEntry(row: {
  id: string;
  label: string | null;
  ip: string | null;
  userAgent: string | null;
  status: string;
  premium: boolean;
  note: string | null;
  decidedBy: string | null;
  decidedAt: Date | null;
  createdAt: Date;
}): QueueEntry {
  return {
    id: row.id,
    label: row.label,
    ip: row.ip,
    userAgent: row.userAgent,
    status: (row.status as QueueStatus) ?? "PENDING",
    premium: row.premium,
    note: row.note,
    decidedBy: row.decidedBy,
    decidedAt: row.decidedAt ? row.decidedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

function byCreatedAt(a: QueueEntry, b: QueueEntry): number {
  return a.createdAt === b.createdAt ? a.id.localeCompare(b.id) : a.createdAt.localeCompare(b.createdAt);
}

function snapshotOf(entry: QueueEntry, all: QueueEntry[]): QueueSnapshot {
  const pending = all.filter((item) => item.status === "PENDING").sort(byCreatedAt);
  const index = pending.findIndex((item) => item.id === entry.id);
  return {
    ...entry,
    position: index >= 0 ? index + 1 : 0,
    ahead: index > 0 ? index : 0,
    pendingCount: pending.length,
  };
}

async function useDb(): Promise<boolean> {
  const state = memory();
  if (state.dbUsable !== null) return state.dbUsable;
  try {
    await prisma.accessQueueEntry.count();
    state.dbUsable = true;
  } catch {
    // Table/client unavailable — the queue runs in memory for this process.
    state.dbUsable = false;
  }
  return state.dbUsable;
}

/** Creates a PENDING ticket for a visitor who entered the correct site code. */
export async function submitQueueEntry(input: QueueSubmitInput): Promise<QueueSnapshot> {
  const label = trimOrNull(input.label, 40);
  const ip = trimOrNull(input.ip, 64);
  const userAgent = trimOrNull(input.userAgent, 240);

  if (await useDb()) {
    try {
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const id = newTicketId();
        try {
          const created = await prisma.accessQueueEntry.create({
            data: { id, label, ip, userAgent },
          });
          const all = (await prisma.accessQueueEntry.findMany({ orderBy: { createdAt: "asc" } })).map(toEntry);
          return snapshotOf(toEntry(created), all);
        } catch (error) {
          // A duplicate ticket id is retried; anything else drops to memory.
          if (String(error).includes("Unique constraint")) continue;
          throw error;
        }
      }
    } catch {
      memory().dbUsable = false;
    }
  }

  const state = memory();
  let id = newTicketId();
  while (state.entries.has(id)) id = newTicketId();
  const entry: QueueEntry = {
    id,
    label,
    ip,
    userAgent,
    status: "PENDING",
    premium: false,
    note: null,
    decidedBy: null,
    decidedAt: null,
    createdAt: new Date().toISOString(),
  };
  state.entries.set(id, entry);
  return snapshotOf(entry, Array.from(state.entries.values()));
}

/** One ticket, with its live position in the queue. */
export async function getQueueEntry(ticketId: string): Promise<QueueSnapshot | null> {
  const trimmed = ticketId.trim();
  if (!trimmed) return null;

  if (await useDb()) {
    try {
      const [entry, all] = await Promise.all([
        prisma.accessQueueEntry.findUnique({ where: { id: trimmed } }),
        prisma.accessQueueEntry.findMany({ orderBy: { createdAt: "asc" } }),
      ]);
      if (!entry) return null;
      return snapshotOf(toEntry(entry), all.map(toEntry));
    } catch {
      memory().dbUsable = false;
    }
  }

  const state = memory();
  const entry = state.entries.get(trimmed);
  if (!entry) return null;
  return snapshotOf(entry, Array.from(state.entries.values()));
}

/** Tickets for the admin console, newest last (reading order = arrival order). */
export async function listQueueEntries(options: { status?: QueueStatus | "ALL"; limit?: number } = {}): Promise<{
  entries: QueueSnapshot[];
  pendingCount: number;
  approvedCount: number;
  rejectedCount: number;
  storage: "database" | "memory";
}> {
  const status = options.status ?? "ALL";
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);

  if (await useDb()) {
    try {
      const [pending, approved, rejected, rows] = await Promise.all([
        prisma.accessQueueEntry.count({ where: { status: "PENDING" } }),
        prisma.accessQueueEntry.count({ where: { status: "APPROVED" } }),
        prisma.accessQueueEntry.count({ where: { status: "REJECTED" } }),
        prisma.accessQueueEntry.findMany({ orderBy: { createdAt: "asc" }, take: 200 }),
      ]);
      const all = rows.map(toEntry);
      const filtered = status === "ALL" ? all : all.filter((entry) => entry.status === status);
      return {
        entries: filtered.slice(0, limit).map((entry) => snapshotOf(entry, all)),
        pendingCount: pending,
        approvedCount: approved,
        rejectedCount: rejected,
        storage: "database",
      };
    } catch {
      memory().dbUsable = false;
    }
  }

  const all = Array.from(memory().entries.values()).sort(byCreatedAt);
  const filtered = status === "ALL" ? all : all.filter((entry) => entry.status === status);
  return {
    entries: filtered.slice(0, limit).map((entry) => snapshotOf(entry, all)),
    pendingCount: all.filter((entry) => entry.status === "PENDING").length,
    approvedCount: all.filter((entry) => entry.status === "APPROVED").length,
    rejectedCount: all.filter((entry) => entry.status === "REJECTED").length,
    storage: "memory",
  };
}

/** Approves, approves with premium, or rejects one ticket. */
export async function decideQueueEntry(
  ticketId: string,
  decision: QueueDecision,
  options: { adminLabel?: string | null; note?: string | null } = {},
): Promise<QueueSnapshot | null> {
  const trimmed = ticketId.trim();
  if (!trimmed) return null;
  const status: QueueStatus = decision === "reject" ? "REJECTED" : "APPROVED";
  const premium = decision === "approve_premium";
  const decidedBy = trimOrNull(options.adminLabel, 190);
  const note = trimOrNull(options.note, 300);

  if (await useDb()) {
    try {
      const existing = await prisma.accessQueueEntry.findUnique({ where: { id: trimmed } });
      if (!existing) return null;
      const updated = await prisma.accessQueueEntry.update({
        where: { id: trimmed },
        data: { status, premium, note, decidedBy, decidedAt: new Date() },
      });
      const all = (await prisma.accessQueueEntry.findMany({ orderBy: { createdAt: "asc" } })).map(toEntry);
      return snapshotOf(toEntry(updated), all);
    } catch {
      memory().dbUsable = false;
    }
  }

  const state = memory();
  const entry = state.entries.get(trimmed);
  if (!entry) return null;
  const next: QueueEntry = {
    ...entry,
    status,
    premium,
    note: note ?? entry.note,
    decidedBy: decidedBy ?? entry.decidedBy,
    decidedAt: new Date().toISOString(),
  };
  state.entries.set(trimmed, next);
  return snapshotOf(next, Array.from(state.entries.values()));
}

/** Bulk approve / reject. Returns the tickets that were actually decided. */
export async function decideQueueEntries(
  ticketIds: string[],
  decision: QueueDecision,
  options: { adminLabel?: string | null; note?: string | null } = {},
): Promise<QueueSnapshot[]> {
  const decided: QueueSnapshot[] = [];
  for (const id of ticketIds.slice(0, 200)) {
    const entry = await decideQueueEntry(id, decision, options);
    if (entry) decided.push(entry);
  }
  return decided;
}

/** Test helper: clears the in-memory fallback (never touches the database). */
export function resetQueueMemory(): void {
  memory().entries.clear();
  memory().dbUsable = null;
}
