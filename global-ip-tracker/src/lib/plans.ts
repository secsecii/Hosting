/**
 * Subscription catalogue — the single source of truth for plan limits.
 *
 * This module is deliberately free of Node/Prisma imports so the same numbers are
 * rendered by the client (pricing page, credit centre) and enforced by the server
 * (billing / batch / geofence APIs). `src/lib/billing.ts` reads the Prisma `Plan`
 * enum, whose members must match `PlanId` below.
 */

export type PlanId = "FREE" | "PRO" | "PREMIUM_PLUS";

export type PlanTone = "slate" | "cyan" | "violet";

export interface PlanDefinition {
  id: PlanId;
  name: string;
  tagline: string;
  /** Monthly price in KRW — display only; upgrades are simulated, no payment is taken. */
  priceKrw: number;
  /** Credits granted when the plan is activated (one-off per upgrade). */
  bonusCredits: number;
  /** Starting balance for a brand-new account. */
  startingCredits: number;
  /**
   * Daily IP lookups (v3.1.0: FREE 10 · PREMIUM 30). `0` still means unlimited
   * for a custom admin override, but no shipped plan uses it any more.
   */
  dailyLimit: number;
  /** Maximum IPs per batch request. */
  batchLimit: number;
  /** Maximum saved geofences; 0 = unlimited. */
  geofenceLimit: number;
  /** Maximum saved waypoints; 0 = unlimited. */
  waypointLimit: number;
  /** Exports unlocked for the plan. */
  exports: ("json" | "csv")[];
  /** ULTRA-EXACT (<=10 m) engine priority — see src/lib/geo.ts. */
  ultraPriority: boolean;
  /** Human-readable feature bullets shown on the cards. */
  features: string[];
  tone: PlanTone;
}

export const PLANS: Record<PlanId, PlanDefinition> = {
  FREE: {
    id: "FREE",
    name: "FREE",
    tagline: "기본 관제 · IP 조회와 GPS 추적",
    priceKrw: 0,
    bonusCredits: 0,
    startingCredits: 100,
    dailyLimit: 10,
    batchLimit: 3,
    geofenceLimit: 3,
    waypointLimit: 10,
    exports: ["json"],
    ultraPriority: false,
    features: [
      "기본 크레딧 100",
      "일일 IP 추적 10회",
      "배치 분석 3개 IP",
      "관리자 접속 승인 대기열",
      "지오펜스 3개 · 웨이포인트 10개",
      "정밀 추적 · 텔레메트리 JSON",
    ],
    tone: "slate",
  },
  PRO: {
    id: "PRO",
    name: "PRO",
    tagline: "운영자용 · 무제한 조회와 배치 분석",
    priceKrw: 9_900,
    bonusCredits: 500,
    startingCredits: 500,
    dailyLimit: 30,
    batchLimit: 15,
    geofenceLimit: 25,
    waypointLimit: 100,
    exports: ["json", "csv"],
    ultraPriority: false,
    features: [
      "가입 즉시 +500 크레딧",
      "일일 IP 추적 30회 (프리미엄)",
      "배치 분석 최대 15개 IP",
      "JSON · CSV 내보내기",
      "지오펜스 25개 · 웨이포인트 100개",
    ],
    tone: "cyan",
  },
  PREMIUM_PLUS: {
    id: "PREMIUM_PLUS",
    name: "PREMIUM+",
    tagline: "초정밀 10m 락 · 전체 리포트",
    priceKrw: 29_000,
    bonusCredits: 2_500,
    startingCredits: 2_500,
    dailyLimit: 30,
    batchLimit: 50,
    geofenceLimit: 0,
    waypointLimit: 0,
    exports: ["json", "csv"],
    ultraPriority: true,
    features: [
      "가입 즉시 +2,500 크레딧",
      "일일 IP 추적 30회 (프리미엄) · 우선 승인",
      "초정밀 ULTRA-EXACT 10m 락 우선 엔진",
      "배치 분석 최대 50개 IP",
      "지오펜스 · 웨이포인트 무제한",
      "우선 라우팅 + JSON/CSV 전체 리포트",
    ],
    tone: "violet",
  },
};

export const PLAN_ORDER: PlanId[] = ["FREE", "PRO", "PREMIUM_PLUS"];

export interface CreditPack {
  id: string;
  credits: number;
  bonus: number;
  priceKrw: number;
  label: string;
}

/** Self-service top-up packs (simulated checkout). */
export const CREDIT_PACKS: CreditPack[] = [
  { id: "pack-500", credits: 500, bonus: 0, priceKrw: 5_000, label: "STARTER" },
  { id: "pack-1500", credits: 1_500, bonus: 150, priceKrw: 13_000, label: "OPERATOR" },
  { id: "pack-5000", credits: 5_000, bonus: 750, priceKrw: 39_000, label: "COMMAND" },
];

/** Credits charged per analysed IP. */
export const CREDIT_COST_PER_LOOKUP = 1;

export function planOf(id: string | null | undefined): PlanDefinition {
  if (id === "PRO") return PLANS.PRO;
  if (id === "PREMIUM_PLUS") return PLANS.PREMIUM_PLUS;
  return PLANS.FREE;
}

export function planName(id: string | null | undefined): string {
  return planOf(id).name;
}

export function isUnlimited(value: number): boolean {
  return value === 0;
}

/**
 * v3.1.0 daily IP-tracking quota. FREE gets 10 lookups a day, every premium tier
 * (PRO · PREMIUM+) gets 30. Guests are always FREE unless an admin approved their
 * queue ticket with premium.
 */
export const DAILY_IP_QUOTA = {
  FREE: 10,
  PREMIUM: 30,
} as const;

/** Human-readable quota line used by the HUD, header and unlock screens. */
export function quotaLabel(usedToday: number, dailyLimit: number, premium: boolean): string {
  const limit = dailyLimit > 0 ? dailyLimit : DAILY_IP_QUOTA.PREMIUM;
  return `오늘 IP 추적: ${usedToday} / ${limit}회${premium ? " · 프리미엄" : ""}`;
}

/**
 * The daily limit actually enforced for an account.
 *
 * v3.1.0 moved the limits to 10 (FREE) / 30 (프리미엄), so the v2 defaults stored on
 * old rows (`20` for FREE, `0` = unlimited) are treated as "no override". Any
 * other positive number is an admin override and wins.
 */
export function effectiveDailyLimit(planId: PlanId | string | null | undefined, rawLimit: number): number {
  const plan = planOf(planId);
  const baseline = plan.id === "FREE" ? DAILY_IP_QUOTA.FREE : DAILY_IP_QUOTA.PREMIUM;
  if (rawLimit <= 0) return baseline;
  if (plan.id === "FREE" && rawLimit === 20) return baseline;
  return rawLimit;
}

/** The message shown when a visitor has spent the whole daily allowance. */
export function quotaBlockedMessage(dailyLimit: number): string {
  const limit = dailyLimit > 0 ? dailyLimit : DAILY_IP_QUOTA.FREE;
  return `오늘 IP 추적 한도(${limit}회)를 모두 사용했어요. 프리미엄(30회) 또는 관리자 승인이 필요해요.`;
}

/** Formats a limit for the UI ("무제한" or "20회/일"). */
export function formatLimit(value: number, unit = "회"): string {
  return value === 0 ? "무제한" : `${value.toLocaleString("ko-KR")}${unit}`;
}

export function nextPlan(id: PlanId): PlanId | null {
  const index = PLAN_ORDER.indexOf(id);
  return index >= 0 && index < PLAN_ORDER.length - 1 ? PLAN_ORDER[index + 1] : null;
}

export function planBadgeTone(id: string | null | undefined): PlanTone {
  return planOf(id).tone;
}

/** True when the plan may use the given export format. */
export function canExport(planId: string | null | undefined, format: "json" | "csv"): boolean {
  return planOf(planId).exports.includes(format);
}

/**
 * High-zoom ("19+") map support. MapLibre renders the raster basemap beyond its
 * native maxzoom by overzooming; the app must allow the camera that far.
 */
export const MAP_ZOOM = {
  /** Absolute maximum the camera may reach (tiles are upscaled past 19). */
  maxZoom: 22,
  /** Native tile detail of the public basemaps. */
  nativeMaxZoom: 19,
  /** One-click presets surfaced in the map toolbar. */
  presets: [15, 18, 19.4, 20, 21, 22] as const,
  /** Zoom used by auto-follow when the ULTRA 10 m lock engages. */
  lockFollowZoom: 19.4,
} as const;
