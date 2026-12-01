import crypto from "node:crypto";
import type { NextRequest } from "next/server";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { ApiError, ok } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { parseJson } from "@/lib/api";
import { registerSchema } from "@/lib/validation";
import { sendVerificationEmail } from "@/lib/mail";
import { rateLimit } from "@/lib/rate-limit";
import { DEFAULT_SETTINGS } from "@/lib/settings";

export const dynamic = "force-dynamic";

export const POST = withApi("/api/auth/register", async (request: NextRequest) => {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  const limit = rateLimit(`register:${ip}`, 5, 10 * 60_000);
  if (!limit.allowed) {
    throw new ApiError(429, "가입 시도가 너무 많습니다. 잠시 후 다시 시도하세요.", "RATE_LIMITED");
  }
  if (!DEFAULT_SETTINGS.features.registration) {
    throw new ApiError(403, "현재 신규 가입이 중단되었습니다.", "REGISTRATION_CLOSED");
  }

  const body = await parseJson(request, registerSchema);
  const email = body.email;
  const nickname = body.nickname;

  const existing = await prisma.user.findFirst({
    where: { OR: [{ email }, { nickname }] },
    select: { email: true, nickname: true },
  });
  if (existing) {
    throw new ApiError(
      409,
      existing.email === email ? "이미 사용 중인 이메일입니다." : "이미 사용 중인 닉네임입니다.",
      "DUPLICATE",
    );
  }

  const passwordHash = await bcrypt.hash(body.password, 12);
  const user = await prisma.user.create({
    data: { email, nickname, name: nickname, passwordHash },
  });

  // v2: every new account starts on FREE with 100 credits, booked in the ledger.
  const startingCredits = 100;
  await prisma.creditTransaction.create({
    data: {
      userId: user.id,
      amount: startingCredits,
      balanceAfter: startingCredits,
      reason: "SIGNUP_BONUS",
      plan: "FREE",
      note: "가입 축하 크레딧",
    },
  });

  const token = crypto.randomBytes(32).toString("hex");
  await prisma.verificationToken.deleteMany({ where: { identifier: email } });
  await prisma.verificationToken.create({
    data: { identifier: email, token, expires: new Date(Date.now() + 24 * 60 * 60_000) },
  });

  const baseUrl = (process.env.NEXT_PUBLIC_APP_URL ?? new URL(request.url).origin).replace(/\/$/, "");
  const verifyUrl = `${baseUrl}/verify-email?token=${token}&email=${encodeURIComponent(email)}`;
  const mail = await sendVerificationEmail(email, nickname, verifyUrl);

  return ok(
    {
      user: { id: user.id, email: user.email, nickname: user.nickname },
      emailSent: mail.delivered,
      // Dev convenience only — never leaks the token in production.
      verifyUrl: process.env.NODE_ENV === "production" ? undefined : mail.previewUrl ?? verifyUrl,
      message: mail.delivered
        ? "가입 확인 메일을 보냈습니다. 메일의 링크를 눌러 인증을 완료하세요."
        : "가입이 접수되었습니다. SMTP가 설정되지 않아 인증 링크를 화면/서버 로그에 표시합니다.",
    },
    { status: 201 },
  );
});
