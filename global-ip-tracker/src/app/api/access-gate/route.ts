import type { NextRequest } from "next/server";
import { cookies } from "next/headers";
import { ApiError, ok, parseJson } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { ACCESS_COOKIE, ACCESS_MAX_AGE_SEC, APPROVED_COOKIE, QUEUE_COOKIE } from "@/lib/access-token";
import { entryState, isValidAccessCode } from "@/lib/site-access";
import { rateLimit } from "@/lib/rate-limit";
import { z } from "zod";

export const dynamic = "force-dynamic";

const codeSchema = z.object({ code: z.string().trim().min(1).max(64) }).strict();

/**
 * Site entry passcode — step 1 of the v3.1.0 gate.
 *
 * GET  /api/access-gate — is this browser inside? (unlocked / approved / admin)
 * POST /api/access-gate — check the passcode. The correct site passcode does NOT
 *                         open the console any more: it returns
 *                         `{ queueRequired: true }` and the client then joins the
 *                         접속 대기열 through `/api/access-queue`. `20130320` is the
 *                         admin passcode and is only accepted on `/api/admin/auth`.
 * DELETE               — lock again (clears access + approval + queue cookies).
 */
export const GET = withApi("/api/access-gate", async () => {
  const state = await entryState();
  return ok({
    unlocked: state.unlocked,
    approved: state.approved,
    admin: state.admin,
    ticketId: state.ticketId,
    premium: state.premium,
    queueRequired: !state.unlocked && !state.approved && !state.admin,
    cookie: ACCESS_COOKIE,
    approvedCookie: APPROVED_COOKIE,
    maxAgeSec: ACCESS_MAX_AGE_SEC,
  });
});

export const POST = withApi("/api/access-gate", async (request: NextRequest) => {
  const forwarded = request.headers.get("x-forwarded-for") ?? "local";
  const limit = rateLimit(`access-gate:${forwarded}`, 8, 60_000);
  if (!limit.allowed) {
    throw new ApiError(429, "암호 시도가 너무 많습니다. 1분 뒤 다시 시도하세요.", "RATE_LIMITED");
  }

  const { code } = await parseJson(request, codeSchema);
  if (!isValidAccessCode(code)) {
    throw new ApiError(401, "접속 암호가 올바르지 않습니다.", "INVALID_ACCESS_CODE");
  }

  // v3.1.0: the site passcode places the visitor in the waiting queue. No access
  // cookie is issued until an admin approves the ticket.
  return ok({
    unlocked: false,
    queueRequired: true,
    siteCodeValid: true,
    notice: "접속 암호 확인 완료. 관리자 수락이 필요합니다 — 접속 대기열로 이동합니다.",
  });
});

export const DELETE = withApi("/api/access-gate", async () => {
  const response = ok({ unlocked: false, approved: false });
  const jar = cookies();
  const queueTicket = jar.get(QUEUE_COOKIE)?.value;
  response.cookies.set({ name: ACCESS_COOKIE, value: "", path: "/", maxAge: 0 });
  response.cookies.set({ name: APPROVED_COOKIE, value: "", path: "/", maxAge: 0 });
  // A pending ticket survives a re-lock so the visitor can resume waiting.
  if (!queueTicket) response.cookies.set({ name: QUEUE_COOKIE, value: "", path: "/", maxAge: 0 });
  return response;
});
