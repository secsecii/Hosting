import type { NextRequest } from "next/server";
import { ApiError, ok, parseJson } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { rateLimit } from "@/lib/rate-limit";
import { adminLoginSchema } from "@/lib/validation";
import {
  ADMIN_COOKIE,
  ADMIN_MAX_AGE_SEC,
  hasAdminPasscode,
  isValidAdminPasscode,
  signAdminToken,
} from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

/**
 * Admin passcode session.
 *
 *   GET    /api/admin/auth  → { authenticated, via, maxAgeSec }
 *   POST   /api/admin/auth  { passcode } → sets the HttpOnly `gip_admin` cookie
 *   DELETE /api/admin/auth  → clears it (lock the console)
 *
 * The passcode itself never leaves the server: only an HMAC-signed token is
 * stored, with an 8 hour expiry.
 */
export const GET = withApi("/api/admin/auth", async () => {
  const authenticated = await hasAdminPasscode();
  return ok({ authenticated, via: authenticated ? "passcode" : null, maxAgeSec: ADMIN_MAX_AGE_SEC });
});

export const POST = withApi("/api/admin/auth", async (request: NextRequest) => {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  const limit = rateLimit(`admin-auth:${forwarded}`, 8, 60_000);
  if (!limit.allowed) {
    throw new ApiError(429, "관리자 암호 시도가 너무 많습니다. 1분 뒤 다시 시도하세요.", "RATE_LIMITED");
  }

  const { passcode } = await parseJson(request, adminLoginSchema);
  if (!isValidAdminPasscode(passcode)) {
    throw new ApiError(401, "관리자 암호가 올바르지 않습니다.", "INVALID_ADMIN_PASSCODE");
  }

  const token = await signAdminToken();
  const response = ok({ authenticated: true, via: "passcode", maxAgeSec: ADMIN_MAX_AGE_SEC });
  response.cookies.set({
    name: ADMIN_COOKIE,
    value: token,
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: ADMIN_MAX_AGE_SEC,
  });
  return response;
});

export const DELETE = withApi("/api/admin/auth", async () => {
  const response = ok({ authenticated: false });
  response.cookies.set({ name: ADMIN_COOKIE, value: "", path: "/", maxAge: 0 });
  return response;
});
