import type { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { ApiError, ok, parseJson } from "@/lib/api";
import { withApi } from "@/lib/with-api";
import { requireUser } from "@/lib/session";
import { profileUpdateSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

export const GET = withApi("/api/users/me", async () => {
  const sessionUser = await requireUser();
  const user = await prisma.user.findUnique({
    where: { id: sessionUser.id },
    select: {
      id: true,
      email: true,
      nickname: true,
      image: true,
      role: true,
      plan: true,
      credits: true,
      dailyLimit: true,
      usedToday: true,
      usageDate: true,
      isSuspended: true,
      planUpdatedAt: true,
      emailVerified: true,
      createdAt: true,
      lastLoginAt: true,
      _count: { select: { memberships: true, messages: true } },
    },
  });
  if (!user) throw new ApiError(404, "사용자를 찾을 수 없습니다.", "USER_NOT_FOUND");
  return ok({ user });
});

export const PATCH = withApi("/api/users/me", async (request: NextRequest) => {
  const sessionUser = await requireUser();
  const body = await parseJson(request, profileUpdateSchema);

  if (body.nickname) {
    const taken = await prisma.user.findFirst({
      where: { nickname: body.nickname, NOT: { id: sessionUser.id } },
      select: { id: true },
    });
    if (taken) throw new ApiError(409, "이미 사용 중인 닉네임입니다.", "DUPLICATE_NICKNAME");
  }

  const updated = await prisma.user.update({
    where: { id: sessionUser.id },
    data: {
      ...(body.nickname ? { nickname: body.nickname, name: body.nickname } : {}),
      ...(typeof body.image !== "undefined" ? { image: body.image === "" ? null : body.image } : {}),
    },
    select: { id: true, email: true, nickname: true, image: true, role: true },
  });

  return ok({ user: updated, message: "프로필이 업데이트되었습니다." });
});

export const DELETE = withApi("/api/users/me", async () => {
  const sessionUser = await requireUser();
  // Deleting one's own account cascades memberships, messages ownership, locations.
  await prisma.user.delete({ where: { id: sessionUser.id } });
  return ok({ deleted: true, message: "계정이 삭제되었습니다. 로그아웃 상태에서 다시 가입할 수 있습니다." });
});
