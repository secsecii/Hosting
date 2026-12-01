import { headers } from "next/headers";
import { prisma } from "@/lib/prisma";
import { getSessionUser, type SessionUser } from "@/lib/session";
import { DAILY_IP_QUOTA, PLANS, effectiveDailyLimit, planOf, type PlanId } from "@/lib/plans";
import { isSameUtcDay, isPremiumExpired } from "@/lib/billing";
import { entryState } from "@/lib/site-access";

/**
 * Resolves "who is asking and what are they allowed to do".
 *
 * The public IP tools keep working when PostgreSQL is not reachable (first-run
 * demo, static preview, CI): the caller is treated as a FREE guest and the daily
 * quota is counted in memory instead of in the users table. Nothing is silently
 * granted beyond the FREE limits.
 *
 * v3.1.0 adds the visitor identity: a browser approved through the 접속 대기열 is
 * counted under its ticket id, and an "approve + premium" ticket gets the 30/day
 * allowance instead of 10.
 */
export interface AccessContext {
  user: SessionUser | null;
  userId: string | null;
  isGuest: boolean;
  isAdmin: boolean;
  plan: PlanId;
  batchLimit: number;
  geofenceLimit: number;
  waypointLimit: number;
  dailyLimit: number;
  usedToday: number;
  credits: number | null;
  suspended: boolean;
  /** false when the users table could not be read (no database / cold start). */
  dbAvailable: boolean;
  /** Premium entitlement (paid plan, admin grant, or a premium queue approval). */
  premium: boolean;
  /** Counter key for the in-memory daily quota (ticket id, user id, or client IP). */
  quotaKey: string;
  /** Queue ticket this browser was approved with, when it came through the queue. */
  approvedTicket: string | null;
}

function clientAddress(): string {
  try {
    const jar = headers();
    const forwarded = jar.get("x-forwarded-for") ?? "";
    const first = forwarded.split(",")[0]?.trim();
    return first || jar.get("x-real-ip") || "local";
  } catch {
    return "local";
  }
}

function guestAccess(
  user: SessionUser | null,
  dbAvailable: boolean,
  entry: { approved: boolean; premium: boolean; ticketId: string | null },
): AccessContext {
  const plan = PLANS.FREE;
  const premium = entry.approved && entry.premium;
  return {
    user,
    userId: user?.id ?? null,
    isGuest: !user,
    isAdmin: user?.role === "ADMIN",
    plan: plan.id,
    batchLimit: plan.batchLimit,
    geofenceLimit: plan.geofenceLimit,
    waypointLimit: plan.waypointLimit,
    dailyLimit: premium ? DAILY_IP_QUOTA.PREMIUM : DAILY_IP_QUOTA.FREE,
    usedToday: 0,
    credits: null,
    suspended: false,
    dbAvailable,
    premium,
    quotaKey: entry.ticketId ? `ticket:${entry.ticketId}` : `ip:${clientAddress()}`,
    approvedTicket: entry.ticketId,
  };
}

export async function resolveAccess(): Promise<AccessContext> {
  let entry = { approved: false, premium: false, ticketId: null as string | null, unlocked: false, admin: false };
  try {
    const state = await entryState();
    entry = { ...entry, ...state };
  } catch {
    /* no cookie context (edge call) — guest without approval */
  }

  let user: SessionUser | null = null;
  try {
    user = await getSessionUser();
  } catch {
    return guestAccess(null, false, entry);
  }
  if (!user) return guestAccess(null, true, entry);

  try {
    const row = await prisma.user.findUnique({
      where: { id: user.id },
      select: {
        plan: true,
        credits: true,
        dailyLimit: true,
        usedToday: true,
        usageDate: true,
        isSuspended: true,
        blocked: true,
        premiumExpiresAt: true,
      },
    });
    if (!row) return guestAccess(user, false, entry);
    // An elapsed premium grant silently falls back to FREE limits.
    const expired = isPremiumExpired(row);
    const plan = expired ? PLANS.FREE : planOf(row.plan);
    return {
      user,
      userId: user.id,
      isGuest: false,
      isAdmin: user.role === "ADMIN",
      plan: plan.id,
      batchLimit: plan.batchLimit,
      geofenceLimit: plan.geofenceLimit,
      waypointLimit: plan.waypointLimit,
      dailyLimit: effectiveDailyLimit(plan.id, expired ? DAILY_IP_QUOTA.FREE : row.dailyLimit),
      usedToday: isSameUtcDay(row.usageDate) ? row.usedToday : 0,
      credits: row.credits,
      suspended: row.isSuspended || row.blocked,
      dbAvailable: true,
      premium: plan.id !== "FREE",
      quotaKey: `user:${user.id}`,
      approvedTicket: entry.ticketId,
    };
  } catch {
    // Database not reachable — FREE limits still apply, counted in memory.
    return guestAccess(user, false, entry);
  }
}

/** Limit for a plan, or 0 when unlimited. */
export function limitFor(kind: "geofence" | "waypoint", planId: string | null | undefined): number {
  const plan = planOf(planId);
  return kind === "geofence" ? plan.geofenceLimit : plan.waypointLimit;
}
