import type { NextRequest } from "next/server";
import { ok } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireAdminAccess } from "@/lib/admin-auth";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

/** GET /api/admin/stats — dashboard counters for the admin console. */
export const GET = withApi("/api/admin/stats", async (_request: NextRequest) => {
  await requireAdminAccess();

  const dayAgo = new Date(Date.now() - 24 * 60 * 60_000);
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60_000);

  const [
    totalUsers,
    newUsersToday,
    totalGroups,
    totalMessages,
    activeLocations,
    totalLocations,
    todayApiCalls,
    todayErrors,
    recentSignups,
    recentGroups,
    planGroups,
    creditTotals,
  ] = await Promise.all([
    prisma.user.count(),
    prisma.user.count({ where: { createdAt: { gte: dayAgo } } }),
    prisma.group.count(),
    prisma.message.count(),
    prisma.groupLocation.findMany({
      where: { sharing: true, updatedAt: { gte: new Date(Date.now() - 90_000) } },
      select: { userId: true },
    }),
    prisma.groupLocation.count({ where: { sharing: true } }),
    prisma.apiLog.count({ where: { createdAt: { gte: dayAgo } } }),
    prisma.errorLog.count({ where: { createdAt: { gte: dayAgo } } }),
    prisma.user.findMany({
      where: { createdAt: { gte: weekAgo } },
      select: { createdAt: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.group.findMany({
      orderBy: { createdAt: "desc" },
      take: 5,
      include: { _count: { select: { members: true } } },
    }),
    prisma.user.groupBy({ by: ["plan"], _count: { _all: true }, _sum: { credits: true } }),
    prisma.creditTransaction.aggregate({
      where: { createdAt: { gte: weekAgo }, amount: { gt: 0 } },
      _sum: { amount: true },
    }),
  ]);

  const onlineUsers = new Set(activeLocations.map((row) => row.userId)).size;

  // 7-day signup series for the admin chart
  const series: { date: string; count: number }[] = [];
  for (let i = 6; i >= 0; i -= 1) {
    const day = new Date();
    day.setHours(0, 0, 0, 0);
    day.setDate(day.getDate() - i);
    const next = new Date(day);
    next.setDate(next.getDate() + 1);
    series.push({
      date: day.toISOString().slice(0, 10),
      count: recentSignups.filter((user) => user.createdAt >= day && user.createdAt < next).length,
    });
  }

  return ok({
    users: { total: totalUsers, newToday: newUsersToday, online: onlineUsers },
    groups: { total: totalGroups, recent: recentGroups },
    messages: { total: totalMessages },
    locations: { sharingNow: totalLocations, activeUsers: onlineUsers },
    usage: { apiCalls24h: todayApiCalls, errors24h: todayErrors },
    // v2 — premium / credit distribution for the admin console.
    plans: planGroups.map((row) => ({
      plan: row.plan,
      users: row._count._all,
      credits: row._sum.credits ?? 0,
    })),
    credits: {
      issued7d: creditTotals._sum.amount ?? 0,
    },
    signupSeries: series,
    generatedAt: new Date().toISOString(),
  });
});
