import type { NextRequest } from "next/server";
import { ApiError, ok, parseJson } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireAdminAccess } from "@/lib/admin-auth";
import { prisma } from "@/lib/prisma";
import { auditIp, writeAuditLog } from "@/lib/audit";
import { z } from "zod";

export const dynamic = "force-dynamic";

const promoCreateSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(3)
      .max(40)
      .regex(/^[A-Za-z0-9_-]+$/, "코드는 영문·숫자·- _ 만 사용합니다.")
      .transform((value) => value.toUpperCase()),
    plan: z.enum(["FREE", "PRO", "PREMIUM_PLUS"]).optional(),
    credits: z.number().int().min(0).max(100_000).default(0),
    durationDays: z.number().int().min(0).max(3650).default(30),
    maxUses: z.number().int().min(0).max(1_000_000).default(0),
    expiresAt: z.string().datetime().optional(),
    note: z.string().trim().max(240).optional(),
  })
  .strict();

/** GET /api/admin/promos — every issued code with usage counters. */
export const GET = withApi("/api/admin/promos", async () => {
  await requireAdminAccess();
  const promos = await prisma.promoCode.findMany({ orderBy: { createdAt: "desc" }, take: 100 });
  return ok({ promos });
});

/** POST /api/admin/promos — issue a new gift code. */
export const POST = withApi("/api/admin/promos", async (request: NextRequest) => {
  const admin = await requireAdminAccess();
  const body = await parseJson(request, promoCreateSchema);

  const existing = await prisma.promoCode.findUnique({ where: { code: body.code }, select: { id: true } });
  if (existing) throw new ApiError(409, "이미 존재하는 코드입니다.", "PROMO_EXISTS");

  const promo = await prisma.promoCode.create({
    data: {
      code: body.code,
      plan: body.plan && body.plan !== "FREE" ? body.plan : null,
      credits: body.credits,
      durationDays: body.durationDays,
      maxUses: body.maxUses,
      expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
      note: body.note ?? null,
    },
  });

  await writeAuditLog(admin, {
    action: "PROMO_CREATED",
    targetType: "SYSTEM",
    targetId: promo.id,
    targetLabel: promo.code,
    after: { plan: promo.plan, credits: promo.credits, durationDays: promo.durationDays, maxUses: promo.maxUses },
    note: body.note ?? null,
    ip: auditIp(request.headers),
  });

  return ok({ promo, message: `코드 ${promo.code}를 발급했습니다.` });
});
