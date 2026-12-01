import { prisma } from "@/lib/prisma";
import { getSessionUser, type SessionUser } from "@/lib/session";
import { PLANS, planOf, type PlanId } from "@/lib/plans";
import { isSameUtcDay, isPremiumExpired } from "@/lib/billing";

/**
 * Resolves "who is asking and what are they allowed to do".
 *
 * The public IP tools keep working when PostgreSQL is not reachable (first-run
 * demo, static preview, CI): in that case the caller is treated as a FREE guest
 * and the database-backed quota is simply not enforced. Nothing is silently
 * granted beyond the FREE limits.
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
}

function guestAccess(user: SessionUser | null, dbAvailable: boolean): AccessContext {
  const plan = PLANS.FREE;
  return {
    user,
    userId: user?.id ?? null,
    isGuest: !user,
    isAdmin: user?.role === "ADMIN",
    plan: plan.id,
    batchLimit: plan.batchLimit,
    geofenceLimit: plan.geofenceLimit,
    waypointLimit: plan.waypointLimit,
    dailyLimit: plan.dailyLimit,
    usedToday: 0,
    credits: null,
    suspended: false,
    dbAvailable,
  };
}

export async function resolveAccess(): Promise<AccessContext> {
  let user: SessionUser | null = null;
  try {
    user = await getSessionUser();
  } catch {
    return guestAccess(null, false);
  }
  if (!user) return guestAccess(null, true);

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
    if (!row) return guestAccess(user, false);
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
      dailyLimit: expired ? plan.dailyLimit : row.dailyLimit,
      usedToday: isSameUtcDay(row.usageDate) ? row.usedToday : 0,
      credits: row.credits,
      suspended: row.isSuspended || row.blocked,
      dbAvailable: true,
    };
  } catch {
    // Database not reachable — FREE limits still apply, quota enforcement is skipped.
    return guestAccess(user, false);
  }
}

/** Limit for a plan, or 0 when unlimited. */
export function limitFor(kind: "geofence" | "waypoint", planId: string | null | undefined): number {
  const plan = planOf(planId);
  return kind === "geofence" ? plan.geofenceLimit : plan.waypointLimit;
}
