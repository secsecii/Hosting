import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { ApiError, ok } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

async function consume(token: string, email: string) {
  const record = await prisma.verificationToken.findFirst({
    where: { token, identifier: email },
  });
  if (!record) throw new ApiError(400, "인증 링크가 올바르지 않습니다.", "INVALID_TOKEN");
  if (record.expires.getTime() < Date.now()) {
    await prisma.verificationToken.deleteMany({ where: { token } });
    throw new ApiError(410, "인증 링크가 만료되었습니다. 인증 메일을 다시 요청하세요.", "TOKEN_EXPIRED");
  }
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) throw new ApiError(404, "해당 이메일의 계정을 찾을 수 없습니다.", "USER_NOT_FOUND");

  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { emailVerified: new Date() } }),
    prisma.verificationToken.deleteMany({ where: { identifier: email } }),
  ]);
  return user;
}

/** Link from the verification email. Redirects to the login screen on success. */
export const GET = withApi("/api/auth/verify-email", async (request: NextRequest) => {
  const url = new URL(request.url);
  const token = url.searchParams.get("token") ?? "";
  const email = (url.searchParams.get("email") ?? "").toLowerCase();
  const redirectTo = (status: "verified" | "error", message?: string) => {
    const target = new URL("/login", url.origin);
    target.searchParams.set(status, message ?? "1");
    return NextResponse.redirect(target);
  };
  if (!token || !email) return redirectTo("error", "링크에 토큰이 없습니다.");
  try {
    await consume(token, email);
    return redirectTo("verified");
  } catch (error) {
    const message = error instanceof ApiError ? error.message : "인증에 실패했습니다.";
    return redirectTo("error", message);
  }
});

/** JSON variant, used by the in-app verification screen. */
export const POST = withApi("/api/auth/verify-email", async (request: NextRequest) => {
  const limit = rateLimit(`verify:${request.headers.get("x-forwarded-for") ?? "local"}`, 10, 60_000);
  if (!limit.allowed) throw new ApiError(429, "요청이 너무 많습니다.", "RATE_LIMITED");

  const body = (await request.json().catch(() => ({}))) as { token?: string; email?: string };
  if (!body.token || !body.email) {
    throw new ApiError(400, "token과 email이 필요합니다.", "MISSING_FIELDS");
  }
  const user = await consume(body.token, body.email.toLowerCase());
  return ok({ verified: true, email: user.email, nickname: user.nickname });
});
