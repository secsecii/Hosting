import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { ApiError, ok, parseJson } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import {
  ACCESS_COOKIE,
  APPROVED_COOKIE,
  APPROVED_MAX_AGE_SEC,
  QUEUE_COOKIE,
  signApprovalToken,
} from "@/lib/access-token";
import { isValidAccessCode } from "@/lib/site-access";
import { accessQueueSubmitSchema } from "@/lib/validation";
import { getQueueEntry, submitQueueEntry } from "@/lib/access-queue";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

function clientIpOf(request: NextRequest): string | null {
  const forwarded = request.headers.get("x-forwarded-for") ?? "";
  const first = forwarded.split(",")[0]?.trim();
  return first || request.headers.get("x-real-ip") || null;
}

function setQueueCookie(response: NextResponse, ticketId: string) {
  response.cookies.set({
    name: QUEUE_COOKIE,
    value: ticketId,
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: APPROVED_MAX_AGE_SEC,
  });
}

/**
 * 접속 대기열 — v3.1.0.
 *
 *   POST /api/access-queue  { code, label? }
 *        → checks the site passcode and places the visitor in the waiting queue.
 *          Returns the ticket id, position and status.
 *   GET  /api/access-queue?ticket=GIP-Q-XXXXXX
 *        → poll one ticket. When an admin has approved it, this response sets the
 *          signed `gip_approved` cookie the middleware accepts.
 *   DELETE /api/access-queue
 *        → leave the queue (clears the ticket and approval cookies).
 */
export const POST = withApi("/api/access-queue", async (request: NextRequest) => {
  const forwarded = clientIpOf(request) ?? "local";
  const limit = rateLimit(`access-queue:${forwarded}`, 10, 60_000);
  if (!limit.allowed) {
    throw new ApiError(429, "대기열 요청이 너무 많습니다. 1분 뒤 다시 시도하세요.", "RATE_LIMITED");
  }

  const body = await parseJson(request, accessQueueSubmitSchema);
  if (!isValidAccessCode(body.code)) {
    throw new ApiError(401, "접속 암호가 올바르지 않습니다.", "INVALID_ACCESS_CODE");
  }

  const entry = await submitQueueEntry({
    label: body.label ?? null,
    ip: clientIpOf(request),
    userAgent: request.headers.get("user-agent"),
  });

  const response = ok({
    ticket: entry,
    queueRequired: true,
    approved: false,
    notice:
      "접속 대기열에 등록되었습니다. 관리자가 수락하면 이 화면이 자동으로 열립니다. 이 창을 닫지 마세요.",
  });
  setQueueCookie(response, entry.id);
  response.cookies.set({ name: ACCESS_COOKIE, value: "", path: "/", maxAge: 0 });
  return response;
});

export const GET = withApi("/api/access-queue", async (request: NextRequest) => {
  const jar = cookies();
  const url = new URL(request.url);
  const ticketId =
    url.searchParams.get("ticket")?.trim() || jar.get(QUEUE_COOKIE)?.value || "";

  if (!ticketId) {
    throw new ApiError(404, "대기열 티켓이 없습니다. 접속 암호를 다시 입력하세요.", "NO_TICKET");
  }

  const entry = await getQueueEntry(ticketId);
  if (!entry) {
    throw new ApiError(404, "대기열 티켓을 찾을 수 없습니다. 접속 암호를 다시 입력하세요.", "TICKET_NOT_FOUND");
  }

  const approved = entry.status === "APPROVED";
  const response = ok({
    ticket: entry,
    approved,
    rejected: entry.status === "REJECTED",
    pending: entry.status === "PENDING",
    premium: entry.premium,
    pollAfterMs: entry.status === "PENDING" ? 3000 : 0,
  });

  if (approved) {
    const token = await signApprovalToken(entry.id, entry.premium);
    response.cookies.set({
      name: APPROVED_COOKIE,
      value: token,
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: APPROVED_MAX_AGE_SEC,
    });
  }

  return response;
});

export const DELETE = withApi("/api/access-queue", async () => {
  const response = ok({ left: true });
  response.cookies.set({ name: QUEUE_COOKIE, value: "", path: "/", maxAge: 0 });
  response.cookies.set({ name: APPROVED_COOKIE, value: "", path: "/", maxAge: 0 });
  return response;
});
