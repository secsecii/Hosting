/**
 * Daily IP-tracking quota — v3.1.0.
 *
 * | plan                    | lookups per day |
 * |-------------------------|-----------------|
 * | FREE (and guests)       | 10              |
 * | PRO · PREMIUM+ (프리미엄) | 30              |
 *
 * Enforcement lives on the server. Signed-in accounts are counted in the
 * `users.usedToday` column through `consumeLookups` (credits + ledger included).
 * Visitors — approved anonymously through the 접속 대기열 — are counted in this
 * process's memory, keyed by their approved ticket (or, without one, by client
 * address), and roll over on the UTC day.
 *
 * If PostgreSQL is unreachable the account path silently degrades to the same
 * in-memory counter, so the limit is still enforced instead of disappearing.
 */

import { ApiError } from "@/lib/api";
import { consumeLookups, type BillingSnapshot } from "@/lib/billing";
import { DAILY_IP_QUOTA, PLANS, planOf, quotaBlockedMessage, quotaLabel, type PlanId } from "@/lib/plans";
import type { AccessContext } from "@/lib/access";

export interface QuotaState {
  plan: PlanId;
  premium: boolean;
  dailyLimit: number;
  usedToday: number;
  remainingToday: number;
  resetsAt: string;
  scope: "account" | "visitor";
  /** e.g. `오늘 IP 추적: 3 / 10회`. */
  label: string;
  /** Credit balance after the charge (null for anonymous visitors). */
  credits: number | null;
}

interface Counter {
  date: string;
  count: number;
}

const globalForQuota = globalThis as unknown as { gipQuota?: Map<string, Counter> };

function counters(): Map<string, Counter> {
  if (!globalForQuota.gipQuota) globalForQuota.gipQuota = new Map();
  return globalForQuota.gipQuota;
}

function utcDate(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

function nextUtcMidnightIso(now = new Date()): string {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1),
  ).toISOString();
}

/** Lookups already spent today under this key (0 after a UTC day change). */
export function visitorUsedToday(key: string, now = new Date()): number {
  const entry = counters().get(key);
  if (!entry || entry.date !== utcDate(now)) return 0;
  return entry.count;
}

function consumeVisitor(key: string, limit: number, count: number, now = new Date()): number {
  const date = utcDate(now);
  const entry = counters().get(key);
  const usedToday = entry && entry.date === date ? entry.count : 0;
  if (limit > 0 && usedToday + count > limit) {
    throw new ApiError(429, quotaBlockedMessage(limit), "DAILY_LIMIT", {
      dailyLimit: limit,
      usedToday,
      remainingToday: Math.max(0, limit - usedToday),
      requested: count,
    });
  }
  counters().set(key, { date, count: usedToday + count });
  return usedToday + count;
}

function premiumOf(plan: PlanId): boolean {
  return plan === "PRO" || plan === "PREMIUM_PLUS";
}

function limitOf(plan: PlanId): number {
  return plan === "FREE" ? DAILY_IP_QUOTA.FREE : DAILY_IP_QUOTA.PREMIUM;
}

function stateOf(input: {
  plan: PlanId;
  dailyLimit: number;
  usedToday: number;
  scope: "account" | "visitor";
  credits?: number | null;
  /** An admin approved this visitor's queue ticket with premium. */
  premiumOverride?: boolean;
}): QuotaState {
  const premium = input.premiumOverride ?? premiumOf(input.plan);
  const dailyLimit = input.dailyLimit > 0 ? input.dailyLimit : limitOf(input.plan);
  return {
    plan: input.plan,
    premium,
    dailyLimit,
    usedToday: input.usedToday,
    remainingToday: Math.max(0, dailyLimit - input.usedToday),
    resetsAt: nextUtcMidnightIso(),
    scope: input.scope,
    label: quotaLabel(input.usedToday, dailyLimit, premium),
    credits: input.credits ?? null,
  };
}

function fromSnapshot(snapshot: BillingSnapshot): QuotaState {
  return stateOf({
    plan: snapshot.plan,
    dailyLimit: snapshot.dailyLimit,
    usedToday: snapshot.usedToday,
    scope: "account",
    credits: snapshot.credits,
    premiumOverride: snapshot.plan !== "FREE",
  });
}

/** Current quota for the caller without spending anything. */
export async function readQuota(access: AccessContext): Promise<QuotaState> {
  if (access.userId && access.dbAvailable) {
    try {
      const { getBillingSnapshot } = await import("@/lib/billing");
      return fromSnapshot(await getBillingSnapshot(access.userId));
    } catch {
      // fall through to the visitor counter
    }
  }
  return stateOf({
    plan: access.plan,
    dailyLimit: access.dailyLimit,
    usedToday: visitorUsedToday(access.quotaKey),
    scope: access.isGuest ? "visitor" : "account",
    premiumOverride: access.premium,
  });
}

/**
 * Spends `count` lookups against today's allowance.
 * Throws 429 DAILY_LIMIT with the product message when the limit is reached.
 */
export async function consumeQuota(
  access: AccessContext,
  count: number,
  options: { enforceDailyLimit?: boolean } = {},
): Promise<QuotaState> {
  if (!Number.isInteger(count) || count < 1) {
    throw new ApiError(422, "조회 수량이 올바르지 않습니다.", "INVALID_COUNT");
  }
  const enforce = options.enforceDailyLimit ?? true;

  if (access.userId && access.dbAvailable) {
    try {
      return fromSnapshot(await consumeLookups(access.userId, count));
    } catch (error) {
      if (error instanceof ApiError) throw error;
      // Database hiccup: fall back to the in-memory counter for this request.
    }
  }

  const plan = planOf(access.plan).id;
  const limit = access.dailyLimit > 0 ? access.dailyLimit : limitOf(plan);
  if (!enforce) {
    const used = visitorUsedToday(access.quotaKey);
    return stateOf({ plan, dailyLimit: limit, usedToday: used, scope: "visitor", premiumOverride: access.premium });
  }
  const used = consumeVisitor(access.quotaKey, limit, count);
  return stateOf({
    plan,
    dailyLimit: limit,
    usedToday: used,
    scope: access.isGuest ? "visitor" : "account",
    premiumOverride: access.premium,
  });
}

/** Reset helper for the admin console / tests (memory counter only). */
export function resetQuotaCounter(key: string): void {
  counters().delete(key);
}

/** Effective daily limit a plan grants (for the pricing page and admin screens). */
export function dailyLimitFor(planId: string | null | undefined): number {
  return limitOf(planOf(planId).id);
}

/** Plan catalogue helper: the FREE limit shown next to "프리미엄(30회)". */
export const FREE_DAILY_LIMIT = PLANS.FREE.dailyLimit;
export const PREMIUM_DAILY_LIMIT = DAILY_IP_QUOTA.PREMIUM;
