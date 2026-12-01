/**
 * Promo / gift codes (v3.0.0).
 *
 * Three built-in codes work on a fresh install and are materialised in the
 * database on first use, so redemptions, usage caps and per-user limits behave
 * exactly like admin-issued codes:
 *
 *   ADMIN2013  → PREMIUM+ 30일 + 1,000 크레딧
 *   GIP2026    → PRO 30일 + 500 크레딧
 *   NEIGHBOR   → 200 크레딧
 *
 * Admins can issue more with the same fields (plan, credits, duration, maxUses).
 */

import { prisma } from "@/lib/prisma";
import type { PlanId } from "@/lib/plans";

export interface PromoDefinition {
  code: string;
  plan: PlanId | null;
  credits: number;
  durationDays: number;
  maxUses: number;
  note: string;
}

export const BUILTIN_PROMOS: PromoDefinition[] = [
  {
    code: "ADMIN2013",
    plan: "PREMIUM_PLUS",
    credits: 1000,
    durationDays: 30,
    maxUses: 0,
    note: "관리자 배포 코드 · PREMIUM+ 30일 + 1,000 크레딧",
  },
  {
    code: "GIP2026",
    plan: "PRO",
    credits: 500,
    durationDays: 30,
    maxUses: 0,
    note: "오픈 기념 코드 · PRO 30일 + 500 크레딧",
  },
  {
    code: "NEIGHBOR",
    plan: null,
    credits: 200,
    durationDays: 0,
    maxUses: 0,
    note: "동네 추적 코드 · 200 크레딧",
  },
];

/** Materialises a built-in code in the database (idempotent). */
export async function ensureBuiltinPromo(code: string) {
  const definition = BUILTIN_PROMOS.find((item) => item.code === code.toUpperCase());
  if (!definition) return null;
  return prisma.promoCode.upsert({
    where: { code: definition.code },
    create: {
      code: definition.code,
      plan: definition.plan ?? undefined,
      credits: definition.credits,
      durationDays: definition.durationDays,
      maxUses: definition.maxUses,
      note: definition.note,
    },
    update: {},
  });
}

export async function findPromo(code: string) {
  const normalized = code.trim().toUpperCase();
  if (!normalized) return null;
  const existing = await prisma.promoCode.findUnique({ where: { code: normalized } });
  if (existing) return existing;
  return ensureBuiltinPromo(normalized);
}
