import { prisma } from "@/lib/prisma";

/**
 * The audit writer accepts a signed-in admin (`id`) or a passcode session
 * (`id: null`). Passcode rows keep a null actorId but a readable email so the
 * trail is never anonymous.
 */
export interface AuditActor {
  id: string | null;
  email: string;
}

/**
 * Admin audit trail.
 *
 * Every admin mutation (plan, role, credits, suspension, deletion) writes one row
 * here so changes can be attributed and reviewed later. Rows are never updated or
 * deleted by the application.
 */

export interface AuditEntry {
  action: string;
  targetType: "USER" | "GROUP" | "SYSTEM";
  targetId?: string | null;
  targetLabel?: string | null;
  before?: unknown;
  after?: unknown;
  note?: string | null;
  ip?: string | null;
}

function toJson(value: unknown): unknown {
  if (value === undefined) return null;
  try {
    // Prisma accepts any JSON-serialisable value for Json fields.
    return JSON.parse(JSON.stringify(value));
  } catch {
    return null;
  }
}

export async function writeAuditLog(actor: AuditActor, entry: AuditEntry): Promise<void> {
  try {
    await prisma.adminAuditLog.create({
      data: {
        actorId: actor.id,
        actorEmail: actor.email || "unknown",
        action: entry.action.slice(0, 80),
        targetType: entry.targetType,
        targetId: entry.targetId ?? null,
        targetLabel: entry.targetLabel?.slice(0, 190) ?? null,
        before: toJson(entry.before) as never,
        after: toJson(entry.after) as never,
        note: entry.note?.slice(0, 300) ?? null,
        ip: entry.ip?.slice(0, 64) ?? null,
      },
    });
  } catch (error) {
    // Audit must not turn a successful change into a 500 — but it must be visible.
    // eslint-disable-next-line no-console
    console.error("[audit] failed to write entry", entry.action, error);
  }
}

/** Client address for audit records (same precedence as the API logger). */
export function auditIp(headers: Headers): string | null {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || headers.get("x-real-ip") || null;
}
