import type { NextRequest } from "next/server";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { ApiError, ok, parseJson } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireUser } from "@/lib/session";
import { passwordChangeSchema } from "@/lib/validation";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

export const POST = withApi("/api/users/me/password", async (request: NextRequest) => {
  const sessionUser = await requireUser();
  const limit = rateLimit(`password:${sessionUser.id}`, 5, 10 * 60_000);
  if (!limit.allowed) throw new ApiError(429, "시도가 너무 많습니다. 잠시 후 다시 시도하세요.", "RATE_LIMITED");

  const body = await parseJson(request, passwordChangeSchema);
  const user = await prisma.user.findUnique({ where: { id: sessionUser.id } });
  if (!user?.passwordHash) throw new ApiError(400, "비밀번호가 설정되지 않은 계정입니다.", "NO_PASSWORD");

  const valid = await bcrypt.compare(body.currentPassword, user.passwordHash);
  if (!valid) throw new ApiError(401, "현재 비밀번호가 올바르지 않습니다.", "INVALID_PASSWORD");

  if (body.currentPassword === body.newPassword) {
    throw new ApiError(422, "새 비밀번호가 현재 비밀번호와 같습니다.", "SAME_PASSWORD");
  }

  const passwordHash = await bcrypt.hash(body.newPassword, 12);
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash } });
  return ok({ changed: true, message: "비밀번호가 변경되었습니다." });
});
