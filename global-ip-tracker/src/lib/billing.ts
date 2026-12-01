import { prisma } from "@/lib/prisma";
import { ApiError } from "@/lib/api";
import {
  CREDIT_COST_PER_LOOKUP,
  PLANS,
  effectiveDailyLimit,
  planOf,
  quotaBlockedMessage,
  type PlanId,
} from "@/lib/plans";

/**
 * Server-side billing engine.
 *
 * Rules enforced here (never only in the UI):
 *  • a suspended account cannot spend credits or analyse IPs;
 *  • the daily lookup counter rolls over on the first request of a new UTC day;
 *  • credits are debited with a ledger row (`CreditTransaction`) in one transaction;
 *  • a plan change sets the plan limits and books its one-off bonus.
 *
 * Daily IP lookups follow v3.1.0: FREE 10, 프리미엄(PRO/PREMIUM+) 30. An admin can
 * override the number per account; `0` still means unlimited for that override.
 */

export type CreditReason = "SIGNUP_BONUS" | "PLAN_BONUS" | "PURCHASE" | "USAGE" | "ADMIN_GRANT" | "ADMIN_DEDUCT" | "REFUND";

export interface BillingSnapshot {
  plan: PlanId;
  planName: string;
  credits: number;
  dailyLimit: number;
  usedToday: number;
  remainingToday: number | null;
  batchLimit: number;
  geofenceLimit: number;
  waypointLimit: number;
  isSuspended: boolean;
  planUpdatedAt: string | null;
  premiumSince: string | null;
  /** v3: when a time-limited premium grant ends (null = lifetime / free). */
  premiumExpiresAt: string | null;
  /** v3: true when a premium grant expired and the account fell back to FREE. */
  planExpired: boolean;
  usageDate: string | null;
  resetsAt: string;
}

function startOfUtcDay(date = new Date()): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function startOfNextUtcDay(date = new Date()): Date {
  const start = startOfUtcDay(date);
  return new Date(start.getTime() + 24 * 60 * 60_000);
}

export function isSameUtcDay(a: Date | null | undefined, b = new Date()): boolean {
  if (!a) return false;
  return startOfUtcDay(a).getTime() === startOfUtcDay(b).getTime();
}

type BillingUserRow = {
  plan: string;
  credits: number;
  dailyLimit: number;
  usedToday: number;
  usageDate: Date | null;
  isSuspended: boolean;
  planUpdatedAt: Date | null;
  premiumSince: Date | null;
  premiumExpiresAt?: Date | null;
};

/** True when a time-limited premium grant has elapsed. */
export function isPremiumExpired(row: { premiumExpiresAt?: Date | null }, now = Date.now()): boolean {
  return Boolean(row.premiumExpiresAt && row.premiumExpiresAt.getTime() <= now);
}

/** The plan a user effectively has right now (expired grants fall back to FREE). */
export function effectivePlan(row: { plan: string; premiumExpiresAt?: Date | null }): PlanId {
  return isPremiumExpired(row) ? "FREE" : planOf(row.plan).id;
}

export function snapshotOf(row: BillingUserRow): BillingSnapshot {
  const expired = isPremiumExpired(row);
  const plan = expired ? PLANS.FREE : planOf(row.plan);
  const usedToday = isSameUtcDay(row.usageDate) ? row.usedToday : 0;
  const dailyLimit = effectiveDailyLimit(plan.id, expired ? PLANS.FREE.dailyLimit : row.dailyLimit);
  return {
    plan: plan.id,
    planName: plan.name,
    credits: row.credits,
    dailyLimit,
    usedToday,
    remainingToday: dailyLimit === 0 ? null : Math.max(0, dailyLimit - usedToday),
    batchLimit: plan.batchLimit,
    geofenceLimit: plan.geofenceLimit,
    waypointLimit: plan.waypointLimit,
    isSuspended: row.isSuspended,
    planUpdatedAt: row.planUpdatedAt?.toISOString() ?? null,
    premiumSince: row.premiumSince?.toISOString() ?? null,
    premiumExpiresAt: row.premiumExpiresAt?.toISOString() ?? null,
    planExpired: expired,
    usageDate: row.usageDate?.toISOString() ?? null,
    resetsAt: startOfNextUtcDay().toISOString(),
  };
}

/** Reads the billing state and rolls the daily counter over when the day changed. */
export async function getBillingSnapshot(userId: string): Promise<BillingSnapshot> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      plan: true,
      credits: true,
      dailyLimit: true,
      usedToday: true,
      usageDate: true,
      isSuspended: true,
      planUpdatedAt: true,
      premiumSince: true,
      premiumExpiresAt: true,
    },
  });
  if (!user) throw new ApiError(404, "사용자를 찾을 수 없습니다.", "USER_NOT_FOUND");

  if (!isSameUtcDay(user.usageDate)) {
    const updated = await prisma.user.update({
      where: { id: userId },
      data: { usedToday: 0, usageDate: startOfUtcDay() },
      select: {
        plan: true,
        credits: true,
        dailyLimit: true,
        usedToday: true,
        usageDate: true,
        isSuspended: true,
        planUpdatedAt: true,
        premiumSince: true,
        premiumExpiresAt: true,
      },
    });
    return snapshotOf(updated);
  }
  return snapshotOf(user);
}

export interface ConsumeResult extends BillingSnapshot {
  charged: number;
  remainingCredits: number;
}

/**
 * Charges `count` IP lookups against the daily allowance and the credit balance.
 * Throws 403 (suspended), 429 (daily limit) or 402 (no credits).
 */
export async function consumeLookups(userId: string, count: number): Promise<ConsumeResult> {
  if (!Number.isInteger(count) || count < 1) {
    throw new ApiError(422, "조회 수량이 올바르지 않습니다.", "INVALID_COUNT");
  }
  const charge = count * CREDIT_COST_PER_LOOKUP;
  const today = startOfUtcDay();

  const result = await prisma.$transaction(async (tx) => {
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: {
        plan: true,
        credits: true,
        dailyLimit: true,
        usedToday: true,
        usageDate: true,
        isSuspended: true,
        planUpdatedAt: true,
        premiumSince: true,
        premiumExpiresAt: true,
      },
    });
    if (!user) throw new ApiError(404, "사용자를 찾을 수 없습니다.", "USER_NOT_FOUND");
    if (user.isSuspended) {
      throw new ApiError(403, "정지된 계정입니다. 관리자에게 문의하세요.", "ACCOUNT_SUSPENDED");
    }

    // An elapsed premium grant falls back to the FREE allowance.
    const effectiveLimit = effectiveDailyLimit(
      isPremiumExpired(user) ? "FREE" : user.plan,
      isPremiumExpired(user) ? PLANS.FREE.dailyLimit : user.dailyLimit,
    );
    const usedToday = isSameUtcDay(user.usageDate) ? user.usedToday : 0;
    if (effectiveLimit > 0 && usedToday + count > effectiveLimit) {
      throw new ApiError(429, quotaBlockedMessage(effectiveLimit), "DAILY_LIMIT", {
        dailyLimit: effectiveLimit,
        usedToday,
        requested: count,
      });
    }
    if (user.credits < charge) {
      throw new ApiError(402, "크레딧이 부족합니다. 크레딧 센터에서 충전하세요.", "CREDIT_EXHAUSTED");
    }

    const nextCredits = user.credits - charge;
    const updated = await tx.user.update({
      where: { id: userId },
      data: {
        credits: nextCredits,
        usedToday: usedToday + count,
        usageDate: today,
      },
      select: {
        plan: true,
        credits: true,
        dailyLimit: true,
        usedToday: true,
        usageDate: true,
        isSuspended: true,
        planUpdatedAt: true,
        premiumSince: true,
        premiumExpiresAt: true,
      },
    });

    await tx.creditTransaction.create({
      data: {
        userId,
        amount: -charge,
        balanceAfter: nextCredits,
        reason: "USAGE",
        plan: updated.plan,
        note: `IP 조회 ${count}건`,
      },
    });

    return { updated, charged: charge };
  });

  return { ...snapshotOf(result.updated), charged: result.charged, remainingCredits: result.updated.credits };
}

export interface GrantOptions {
  userId: string;
  amount: number;
  reason: CreditReason;
  note?: string | null;
  actorId?: string | null;
  plan?: PlanId | null;
}

/** Adds (or subtracts, with a negative amount) credits and books the ledger row. */
export async function grantCredits(options: GrantOptions): Promise<{ credits: number; balanceAfter: number }> {
  const { userId, amount } = options;
  if (!Number.isInteger(amount) || amount === 0) {
    throw new ApiError(422, "크레딧 수량이 올바르지 않습니다.", "INVALID_AMOUNT");
  }
  if (Math.abs(amount) > 1_000_000) {
    throw new ApiError(422, "한 번에 처리할 수 있는 크레딧은 1,000,000개까지입니다.", "AMOUNT_TOO_LARGE");
  }

  return prisma.$transaction(async (tx) => {
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { credits: true, plan: true },
    });
    if (!user) throw new ApiError(404, "사용자를 찾을 수 없습니다.", "USER_NOT_FOUND");

    const next = user.credits + amount;
    if (next < 0) {
      throw new ApiError(400, "잔액보다 많은 크레딧을 차감할 수 없습니다.", "INSUFFICIENT_CREDITS");
    }

    const updated = await tx.user.update({
      where: { id: userId },
      data: { credits: next },
      select: { credits: true },
    });

    await tx.creditTransaction.create({
      data: {
        userId,
        actorId: options.actorId ?? null,
        amount,
        balanceAfter: updated.credits,
        reason: options.reason,
        plan: options.plan ?? user.plan,
        note: options.note?.slice(0, 240) ?? null,
      },
    });

    return { credits: updated.credits, balanceAfter: updated.credits };
  });
}

export interface ChangePlanOptions {
  userId: string;
  plan: PlanId;
  actorId?: string | null;
  note?: string | null;
  /** Admin-initiated changes skip the bonus; self-service upgrades book it. */
  applyBonus?: boolean;
}

export async function changePlan(options: ChangePlanOptions): Promise<{
  plan: PlanId;
  credits: number;
  dailyLimit: number;
  bonus: number;
}> {
  const definition = PLANS[options.plan];
  if (!definition) throw new ApiError(422, "알 수 없는 플랜입니다.", "INVALID_PLAN");

  const applyBonus = options.applyBonus ?? true;

  return prisma.$transaction(async (tx) => {
    const user = await tx.user.findUnique({
      where: { id: options.userId },
      select: { plan: true, credits: true },
    });
    if (!user) throw new ApiError(404, "사용자를 찾을 수 없습니다.", "USER_NOT_FOUND");

    // One plan bonus per plan, ever: without this a user could farm credits by
    // cycling FREE → PRO → FREE → PRO.
    const alreadyGranted = await tx.creditTransaction.findFirst({
      where: { userId: options.userId, reason: "PLAN_BONUS", plan: options.plan },
      select: { id: true },
    });
    const bonus =
      applyBonus && user.plan !== options.plan && !alreadyGranted ? definition.bonusCredits : 0;
    const nextCredits = user.credits + bonus;
    const now = new Date();

    await tx.user.update({
      where: { id: options.userId },
      data: {
        plan: options.plan,
        credits: nextCredits,
        dailyLimit: definition.dailyLimit,
        planUpdatedAt: now,
        ...(definition.id === "FREE" ? { premiumSince: null, premiumExpiresAt: null } : { premiumSince: now }),
        // A self-service plan purchase is not time-limited; admin grants set their
        // own expiry afterwards.
        ...(applyBonus ? { premiumExpiresAt: null } : {}),
      },
    });

    if (bonus > 0) {
      await tx.creditTransaction.create({
        data: {
          userId: options.userId,
          actorId: options.actorId ?? null,
          amount: bonus,
          balanceAfter: nextCredits,
          reason: "PLAN_BONUS",
          plan: options.plan,
          note: options.note?.slice(0, 240) ?? `${definition.name} 플랜 보너스`,
        },
      });
    }

    return {
      plan: options.plan,
      credits: nextCredits,
      dailyLimit: definition.dailyLimit,
      bonus,
    };
  });
}

/** Recent ledger rows for the credit centre UI. */
export async function recentTransactions(userId: string, take = 20) {
  return prisma.creditTransaction.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take,
    select: {
      id: true,
      amount: true,
      balanceAfter: true,
      reason: true,
      plan: true,
      note: true,
      createdAt: true,
      actor: { select: { nickname: true } },
    },
  });
}
