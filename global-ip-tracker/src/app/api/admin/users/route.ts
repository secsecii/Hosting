import type { NextRequest } from "next/server";
import { ok } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireAdminAccess } from "@/lib/admin-auth";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/users
 *   ?q=            email / nickname search
 *   ?role=USER|ADMIN
 *   ?plan=FREE|PRO|PREMIUM_PLUS
 *   ?status=active|suspended|blocked|verified|unverified
 *   ?page=        1-based page (20 per page)
 *   ?sort=newest|credits|plan
 *
 * Admin only: `requireAdmin` answers 401 without a session and 403 for a
 * non-admin, and re-reads the role from the database so a revoked admin loses
 * access immediately.
 */
export const GET = withApi("/api/admin/users", async (request: NextRequest) => {
  await requireAdminAccess();
  const url = new URL(request.url);
  const query = (url.searchParams.get("q") ?? "").trim();
  const role = url.searchParams.get("role");
  const plan = url.searchParams.get("plan");
  const status = url.searchParams.get("status");
  const sort = url.searchParams.get("sort") ?? "newest";
  const page = Math.max(1, Number(url.searchParams.get("page") ?? 1));
  const take = 20;

  const and: Prisma.UserWhereInput[] = [];
  if (query) {
    and.push({
      OR: [
        { email: { contains: query, mode: "insensitive" } },
        { nickname: { contains: query, mode: "insensitive" } },
      ],
    });
  }
  if (status === "verified") and.push({ OR: [{ emailVerified: { not: null } }, { isVerified: true }] });

  const where: Prisma.UserWhereInput = {
    ...(and.length > 0 ? { AND: and } : {}),
    ...(role === "ADMIN" || role === "USER" ? { role } : {}),
    ...(plan === "FREE" || plan === "PRO" || plan === "PREMIUM_PLUS" ? { plan } : {}),
    ...(status === "suspended" ? { isSuspended: true } : {}),
    ...(status === "blocked" ? { blocked: true } : {}),
    ...(status === "active" ? { isSuspended: false, blocked: false } : {}),
    ...(status === "unverified" ? { emailVerified: null } : {}),
    ...(status === "vip" ? { isVip: true } : {}),
    ...(status === "premium" ? { plan: { not: "FREE" } } : {}),
  };

  const orderBy: Prisma.UserOrderByWithRelationInput =
    sort === "credits" ? { credits: "desc" } : sort === "plan" ? { plan: "desc" } : { createdAt: "desc" };

  const [total, users] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      orderBy,
      skip: (page - 1) * take,
      take,
      select: {
        id: true,
        email: true,
        nickname: true,
        role: true,
        plan: true,
        credits: true,
        dailyLimit: true,
        usedToday: true,
        usageDate: true,
        isSuspended: true,
        blocked: true,
        emailVerified: true,
        image: true,
        createdAt: true,
        lastLoginAt: true,
        lastIp: true,
        planUpdatedAt: true,
        premiumSince: true,
        premiumExpiresAt: true,
        isVip: true,
        isVerified: true,
        adminNote: true,
        _count: { select: { memberships: true, messages: true, creditTx: true } },
      },
    }),
  ]);

  return ok({ users, total, page, pages: Math.max(1, Math.ceil(total / take)), filters: { query, role, plan, status, sort } });
});
