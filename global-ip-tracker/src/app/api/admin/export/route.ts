import { NextResponse, type NextRequest } from "next/server";
import { ok } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireAdminAccess } from "@/lib/admin-auth";
import { prisma } from "@/lib/prisma";
import { toCsv } from "@/lib/csv";
import type { Prisma } from "@prisma/client";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/export?format=json|csv&scope=all|users|lookups|audit
 *
 * Full-data report for the admin console. CSV cells go through the same
 * formula-injection guard used by the user-facing exports.
 */
export const GET = withApi("/api/admin/export", async (request: NextRequest) => {
  await requireAdminAccess();
  const url = new URL(request.url);
  const format = url.searchParams.get("format") === "csv" ? "csv" : "json";
  const scope = (url.searchParams.get("scope") ?? "all") as "all" | "users" | "lookups" | "audit";
  const take = Math.min(2000, Math.max(20, Number(url.searchParams.get("limit") ?? 500)));
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");

  const userWhere: Prisma.UserWhereInput = {};
  const [users, lookups, audits, credits] = await Promise.all([
    scope === "all" || scope === "users"
      ? prisma.user.findMany({
          where: userWhere,
          orderBy: { createdAt: "desc" },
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
            isSuspended: true,
            blocked: true,
            isVip: true,
            isVerified: true,
            emailVerified: true,
            premiumExpiresAt: true,
            lastLoginAt: true,
            lastIp: true,
            createdAt: true,
            _count: { select: { memberships: true, messages: true, creditTx: true, lookups: true } },
          },
        })
      : Promise.resolve([]),
    scope === "all" || scope === "lookups"
      ? prisma.lookupLog.findMany({ orderBy: { createdAt: "desc" }, take })
      : Promise.resolve([]),
    scope === "all" || scope === "audit"
      ? prisma.adminAuditLog.findMany({ orderBy: { createdAt: "desc" }, take })
      : Promise.resolve([]),
    scope === "all" ? prisma.creditTransaction.findMany({ orderBy: { createdAt: "desc" }, take: 300 }) : Promise.resolve([]),
  ]);

  const generatedAt = new Date().toISOString();

  if (format === "json") {
    const response = ok({ generatedAt, scope, counts: { users: users.length, lookups: lookups.length, audits: audits.length, credits: credits.length }, users, lookups, audits, credits });
    response.headers.set("content-disposition", `attachment; filename="gip-admin-export-${stamp}.json"`);
    return response;
  }

  const blocks: string[] = [];
  blocks.push(
    toCsv(["SECTION", "FIELD", "VALUE"], [
      ["META", "APP", "GLOBAL IP TRACKER"],
      ["META", "VERSION", "3.0.0"],
      ["META", "GENERATED_AT", generatedAt],
      ["META", "SCOPE", scope],
    ]),
  );

  if (users.length > 0) {
    blocks.push(
      toCsv(
        [
          "ID",
          "EMAIL",
          "NICKNAME",
          "ROLE",
          "PLAN",
          "CREDITS",
          "DAILY_LIMIT",
          "USED_TODAY",
          "SUSPENDED",
          "BLOCKED",
          "VIP",
          "VERIFIED",
          "EMAIL_VERIFIED",
          "PREMIUM_EXPIRES_AT",
          "LAST_LOGIN_AT",
          "LAST_IP",
          "LOOKUPS",
          "CREATED_AT",
        ],
        users.map((user) => [
          user.id,
          user.email,
          user.nickname,
          user.role,
          user.plan,
          user.credits,
          user.dailyLimit,
          user.usedToday,
          user.isSuspended ? "YES" : "NO",
          user.blocked ? "YES" : "NO",
          user.isVip ? "YES" : "NO",
          user.isVerified ? "YES" : "NO",
          user.emailVerified?.toISOString() ?? "",
          user.premiumExpiresAt?.toISOString() ?? "",
          user.lastLoginAt?.toISOString() ?? "",
          user.lastIp ?? "",
          user._count.lookups,
          user.createdAt.toISOString(),
        ]),
      ),
    );
  }

  if (lookups.length > 0) {
    blocks.push(
      toCsv(
        ["USER_ID", "IP", "COUNTRY", "STATE", "CITY", "DISTRICT", "NEIGHBORHOOD", "ROAD", "POSTAL", "LATITUDE", "LONGITUDE", "ISP", "ASN", "RISK", "SOURCE", "CREATED_AT"],
        lookups.map((row) => [
          row.userId ?? "",
          row.ip,
          row.country,
          row.region,
          row.city,
          row.district,
          row.neighborhood,
          row.road,
          row.postal,
          row.latitude,
          row.longitude,
          row.isp,
          row.asn,
          row.riskScore,
          row.source,
          row.createdAt.toISOString(),
        ]),
      ),
    );
  }

  if (audits.length > 0) {
    blocks.push(
      toCsv(
        ["ACTOR", "ACTION", "TARGET_TYPE", "TARGET_ID", "TARGET", "NOTE", "IP", "CREATED_AT", "BEFORE", "AFTER"],
        audits.map((row) => [
          row.actorEmail,
          row.action,
          row.targetType,
          row.targetId,
          row.targetLabel,
          row.note,
          row.ip,
          row.createdAt.toISOString(),
          JSON.stringify(row.before ?? null),
          JSON.stringify(row.after ?? null),
        ]),
      ),
    );
  }

  return new NextResponse(blocks.join("\r\n"), {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="gip-admin-export-${stamp}.csv"`,
      "cache-control": "no-store",
    },
  });
});
