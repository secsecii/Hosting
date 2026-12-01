import type { NextRequest } from "next/server";
import { cookies } from "next/headers";
import { ApiError, ok, parseJson } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { ACCESS_COOKIE, ACCESS_MAX_AGE_SEC, signAccessToken, verifyAccessToken } from "@/lib/access-token";
import { isValidAccessCode } from "@/lib/site-access";
import { rateLimit } from "@/lib/rate-limit";
import { z } from "zod";

export const dynamic = "force-dynamic";

const codeSchema = z.object({ code: z.string().trim().min(1).max(64) }).strict();

/**
 * Site entry passcode.
 *
 * GET  /api/access-gate — is this browser unlocked?
 * POST /api/access-gate — check the passcode and set an HttpOnly signed cookie.
 * DELETE               — lock again (clears the cookie).
 *
 * The passcode is verified on the server; it is never sent to the client.
 */
export const GET = withApi("/api/access-gate", async () => {
  const token = cookies().get(ACCESS_COOKIE)?.value;
  return ok({ unlocked: await verifyAccessToken(token), cookie: ACCESS_COOKIE, maxAgeSec: ACCESS_MAX_AGE_SEC });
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

  const token = await signAccessToken();
  const response = ok({ unlocked: true, maxAgeSec: ACCESS_MAX_AGE_SEC });
  response.cookies.set({
    name: ACCESS_COOKIE,
    value: token,
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: ACCESS_MAX_AGE_SEC,
  });
  return response;
});

export const DELETE = withApi("/api/access-gate", async () => {
  const response = ok({ unlocked: false });
  response.cookies.set({ name: ACCESS_COOKIE, value: "", path: "/", maxAge: 0 });
  return response;
});
