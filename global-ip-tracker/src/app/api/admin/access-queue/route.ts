import type { NextRequest } from "next/server";
import { ApiError, ok, parseJson } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { adminLabel, auditActor, requireAdminAccess } from "@/lib/admin-auth";
import { decideQueueEntries, decideQueueEntry, listQueueEntries } from "@/lib/access-queue";
import { auditIp, writeAuditLog } from "@/lib/audit";
import { adminQueueDecisionSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

/**
 * 관리자 접속 대기열 — v3.1.0.
 *
 *   GET  /api/admin/access-queue?status=PENDING|APPROVED|REJECTED|ALL
 *        → every ticket with its queue position and the pending/approved counts.
 *   POST /api/admin/access-queue
 *        { id, action: "approve" | "approve_premium" | "reject", note? }
 *        { ids: [...], action, note? }  (bulk)
 *        → decides one ticket or a whole batch; approve_premium gives the visitor
 *          the 30/day premium quota.
 */
export const GET = withApi("/api/admin/access-queue", async (request: NextRequest) => {
  await requireAdminAccess();
  const url = new URL(request.url);
  const raw = (url.searchParams.get("status") ?? "ALL").toUpperCase();
  const status = ["PENDING", "APPROVED", "REJECTED", "ALL"].includes(raw)
    ? (raw as "PENDING" | "APPROVED" | "REJECTED" | "ALL")
    : "ALL";
  const limit = Number(url.searchParams.get("limit") ?? 50);

  const result = await listQueueEntries({ status, limit: Number.isFinite(limit) ? limit : 50 });
  return ok({
    ...result,
    status,
    rules: {
      approve: "대기열에서 바로 입장 (FREE 한도 10회/일)",
      approvePremium: "입장 + 프리미엄 (30회/일)",
      reject: "입장 거절",
    },
  });
});

export const POST = withApi("/api/admin/access-queue", async (request: NextRequest) => {
  const principal = await requireAdminAccess();
  const body = await parseJson(request, adminQueueDecisionSchema);

  const ids = body.ids && body.ids.length > 0 ? body.ids : body.id ? [body.id] : [];
  if (ids.length === 0) {
    throw new ApiError(422, "결정할 대기열 티켓을 지정하세요.", "MISSING_TICKET");
  }

  const actor = adminLabel(principal);
  const decided =
    ids.length === 1
      ? [await decideQueueEntry(ids[0], body.action, { adminLabel: actor, note: body.note ?? null })].filter(
          (entry): entry is NonNullable<typeof entry> => Boolean(entry),
        )
      : await decideQueueEntries(ids, body.action, { adminLabel: actor, note: body.note ?? null });

  if (decided.length === 0) {
    throw new ApiError(404, "대기열 티켓을 찾을 수 없습니다.", "TICKET_NOT_FOUND");
  }

  try {
    await writeAuditLog(auditActor(principal), {
      action:
        body.action === "reject"
          ? "ACCESS_QUEUE_REJECT"
          : body.action === "approve_premium"
            ? "ACCESS_QUEUE_APPROVE_PREMIUM"
            : "ACCESS_QUEUE_APPROVE",
      targetType: "SYSTEM",
      targetId: decided.length === 1 ? decided[0].id : null,
      targetLabel: decided.length === 1 ? decided[0].label ?? decided[0].id : `${decided.length} tickets`,
      before: { status: "PENDING" },
      after: { status: decided[0].status, premium: decided[0].premium },
      note: body.note ?? null,
      ip: auditIp(request.headers),
    });
  } catch {
    // Audit is best-effort; the decision itself already stands.
  }

  return ok({
    decided,
    count: decided.length,
    action: body.action,
    message:
      body.action === "reject"
        ? `${decided.length}건을 거절했습니다.`
        : body.action === "approve_premium"
          ? `${decided.length}건을 프리미엄으로 수락했습니다 (30회/일).`
          : `${decided.length}건을 수락했습니다 (10회/일).`,
  });
});
