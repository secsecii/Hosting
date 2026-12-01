import { PrismaClient, type Plan, type Role } from "@prisma/client";
import bcrypt from "bcryptjs";
import crypto from "node:crypto";

const prisma = new PrismaClient();

const PLAN_LIMITS: Record<Plan, { credits: number; dailyLimit: number }> = {
  FREE: { credits: 100, dailyLimit: 10 },
  PRO: { credits: 500, dailyLimit: 30 },
  PREMIUM_PLUS: { credits: 2_500, dailyLimit: 30 },
};

function inviteCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const pick = () =>
    Array.from({ length: 4 }, () => alphabet[crypto.randomInt(0, alphabet.length)]).join("");
  return `GIP-${pick()}-${pick()}`;
}

const DEMO_FENCE_ID = "seed-demo-geofence";

async function upsertUser(input: {
  email: string;
  nickname: string;
  password: string;
  role: Role;
  plan: Plan;
}) {
  const passwordHash = await bcrypt.hash(input.password, 12);
  const limits = PLAN_LIMITS[input.plan];
  const user = await prisma.user.upsert({
    where: { email: input.email },
    update: {
      role: input.role,
      plan: input.plan,
      credits: limits.credits,
      dailyLimit: limits.dailyLimit,
      planUpdatedAt: new Date(),
      ...(input.plan === "FREE" ? { premiumSince: null } : { premiumSince: new Date() }),
    },
    create: {
      email: input.email,
      nickname: input.nickname,
      name: input.nickname,
      passwordHash,
      role: input.role,
      plan: input.plan,
      credits: limits.credits,
      dailyLimit: limits.dailyLimit,
      emailVerified: new Date(),
      planUpdatedAt: new Date(),
      ...(input.plan === "FREE" ? {} : { premiumSince: new Date() }),
    },
  });

  // One ledger row per seeded account so the credit centre is not empty on first run.
  const existing = await prisma.creditTransaction.findFirst({
    where: { userId: user.id, reason: "SIGNUP_BONUS" },
    select: { id: true },
  });
  if (!existing) {
    await prisma.creditTransaction.create({
      data: {
        userId: user.id,
        amount: limits.credits,
        balanceAfter: limits.credits,
        reason: "SIGNUP_BONUS",
        plan: input.plan,
        note: "시드 계정 초기 크레딧",
      },
    });
  }

  return user;
}

async function main() {
  const admin = await upsertUser({
    email: "admin@example.com",
    nickname: "ADMIN",
    password: "Admin1234!",
    role: "ADMIN",
    plan: "PREMIUM_PLUS",
  });
  const demo = await upsertUser({
    email: "demo@example.com",
    nickname: "DEMO",
    password: "Demo1234!",
    role: "USER",
    plan: "FREE",
  });
  const second = await upsertUser({
    email: "agent@example.com",
    nickname: "AGENT_K",
    password: "Agent1234!",
    role: "USER",
    plan: "PRO",
  });

  const existing = await prisma.group.findFirst({ where: { ownerId: demo.id } });
  const group =
    existing ??
    (await prisma.group.create({
      data: {
        name: "GLOBAL OPS",
        description: "실시간 위치 공유 데모 그룹",
        inviteCode: inviteCode(),
        ownerId: demo.id,
        members: {
          create: [
            { userId: demo.id, role: "OWNER" },
            { userId: second.id, role: "MEMBER" },
          ],
        },
      },
    }));

  const seededMessage = await prisma.message.findFirst({ where: { groupId: group.id, kind: "SYSTEM" } });
  if (!seededMessage) {
    await prisma.message.create({
      data: {
        groupId: group.id,
        userId: null,
        kind: "SYSTEM",
        content: "시드 데이터로 생성된 그룹입니다. 위치 공유를 시작해 보세요.",
      },
    });
  }

  // A sample 100 m geofence around the app's home city (Mangmi-dong, Busan).
  const fence = await prisma.geofence.upsert({
    where: { id: DEMO_FENCE_ID },
    update: {},
    create: {
      id: DEMO_FENCE_ID,
      userId: demo.id,
      name: "데모 관제 구역",
      latitude: 35.1724,
      longitude: 129.1014,
      radiusM: 100,
      color: "#22d3ee",
      active: true,
    },
  });

  const waypoint = await prisma.waypoint.findFirst({ where: { userId: demo.id, name: "DEMO HQ" } });
  if (!waypoint) {
    await prisma.waypoint.create({
      data: {
        userId: demo.id,
        name: "DEMO HQ",
        latitude: 35.1724,
        longitude: 129.1014,
        accuracy: 8,
        source: "GPS",
        note: "시드 웨이포인트",
      },
    });
  }

  // v3.1.0 — built-in promo codes so code redemption works on a fresh install.
  const promos = [
    { code: "ADMIN2013", plan: "PREMIUM_PLUS" as const, credits: 1000, durationDays: 30, maxUses: 0, note: "관리자 배포 코드 · PREMIUM+ 30일 + 1,000 크레딧" },
    { code: "GIP2026", plan: "PRO" as const, credits: 500, durationDays: 30, maxUses: 0, note: "오픈 기념 코드 · PRO 30일 + 500 크레딧" },
    { code: "NEIGHBOR", plan: null, credits: 200, durationDays: 0, maxUses: 0, note: "동네 추적 코드 · 200 크레딧" },
  ];
  for (const promo of promos) {
    await prisma.promoCode.upsert({ where: { code: promo.code }, update: {}, create: promo });
  }

  // v3.1.0 — one recorded lookup for the demo account so the admin inspector has data.
  const lookupExists = await prisma.lookupLog.findFirst({ where: { userId: demo.id, ip: "8.8.8.8" } });
  if (!lookupExists) {
    await prisma.lookupLog.create({
      data: {
        userId: demo.id,
        ip: "8.8.8.8",
        version: 4,
        country: "United States",
        countryCode: "US",
        region: "California",
        city: "Mountain View",
        district: "Santa Clara County",
        neighborhood: "Mountain View",
        road: "Amphitheatre Pkwy",
        postal: "94043",
        latitude: 37.4056,
        longitude: -122.0775,
        timezone: "America/Los_Angeles",
        isp: "Google LLC",
        org: "Google Public DNS",
        asn: "AS15169",
        riskScore: 20,
        hosting: true,
        source: "ANALYZE",
      },
    });
  }

  // eslint-disable-next-line no-console
  console.info(`
  Seed complete · v3.1.0 (plans · credits · geofence · premium · promo · lookups)
  ────────────────────────────────────────────────
  ADMIN  admin@example.com / Admin1234!  PREMIUM_PLUS · ${PLAN_LIMITS.PREMIUM_PLUS.credits} cr
  DEMO   demo@example.com  / Demo1234!   FREE · ${PLAN_LIMITS.FREE.credits} cr
  AGENT  agent@example.com / Agent1234!  PRO · ${PLAN_LIMITS.PRO.credits} cr
  GROUP  ${group.name} · invite ${group.inviteCode}
  FENCE  ${fence.name} · ${fence.radiusM} m
  PROMO  ADMIN2013 · GIP2026 · NEIGHBOR
  ADMIN CONSOLE  /admin → passcode 20130320 (or ADMIN_PASSCODE)
  ────────────────────────────────────────────────
  Change these passwords before deploying.
  `);
}

main()
  .catch((error) => {
    // eslint-disable-next-line no-console
    console.error(error);
    process.exit(1);
  })
  .finally(() => void prisma.$disconnect());
