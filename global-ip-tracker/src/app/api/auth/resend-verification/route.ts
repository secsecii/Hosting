import crypto from "node:crypto";
import type { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { ApiError, ok, parseJson } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { emailSchema } from "@/lib/validation";
import { sendVerificationEmail } from "@/lib/mail";
import { rateLimit } from "@/lib/rate-limit";
import { z } from "zod";

export const dynamic = "force-dynamic";

const schema = z.object({ email: emailSchema });

export const POST = withApi("/api/auth/resend-verification", async (request: NextRequest) => {
  const limit = rateLimit(`resend:${request.headers.get("x-forwarded-for") ?? "local"}`, 5, 10 * 60_000);
  if (!limit.allowed) throw new ApiError(429, "요청이 너무 많습니다.", "RATE_LIMITED");

  const { email } = await parseJson(request, schema);
  const user = await prisma.user.findUnique({ where: { email } });
  // Always answer the same way so the endpoint cannot be used to enumerate accounts.
  if (!user || user.emailVerified) {
    return ok({ sent: true, message: "인증 메일을 다시 보냈습니다." });
  }

  const token = crypto.randomBytes(32).toString("hex");
  await prisma.verificationToken.deleteMany({ where: { identifier: email } });
  await prisma.verificationToken.create({
    data: { identifier: email, token, expires: new Date(Date.now() + 24 * 60 * 60_000) },
  });

  const baseUrl = (process.env.NEXT_PUBLIC_APP_URL ?? new URL(request.url).origin).replace(/\/$/, "");
  const verifyUrl = `${baseUrl}/verify-email?token=${token}&email=${encodeURIComponent(email)}`;
  const mail = await sendVerificationEmail(email, user.nickname, verifyUrl);

  return ok({
    sent: true,
    message: "인증 메일을 다시 보냈습니다.",
    verifyUrl: process.env.NODE_ENV === "production" ? undefined : mail.previewUrl ?? verifyUrl,
  });
});
