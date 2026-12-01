import { auth } from "@/lib/auth";
import { ApiError } from "@/lib/api";
import { prisma } from "@/lib/prisma";

export type SessionUser = {
  id: string;
  email: string;
  nickname: string;
  role: "USER" | "ADMIN";
  image: string | null;
};

export async function getSessionUser(): Promise<SessionUser | null> {
  const session = await auth();
  const user = session?.user;
  if (!user?.id) return null;
  return {
    id: user.id,
    email: user.email ?? "",
    nickname: user.nickname ?? user.name ?? "",
    role: user.role === "ADMIN" ? "ADMIN" : "USER",
    image: user.image ?? null,
  };
}

export async function requireUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) throw new ApiError(401, "로그인이 필요합니다.", "UNAUTHORIZED");
  const blocked = await prisma.user.findUnique({ where: { id: user.id }, select: { blocked: true } });
  if (blocked?.blocked) throw new ApiError(403, "차단된 계정입니다.", "BLOCKED");
  return user;
}

export async function requireAdmin(): Promise<SessionUser> {
  const user = await requireUser();
  // Re-read the role from the database: a role change must take effect immediately,
  // even while an old JWT is still valid.
  const dbUser = await prisma.user.findUnique({ where: { id: user.id }, select: { role: true } });
  if (dbUser?.role !== "ADMIN") throw new ApiError(403, "관리자 권한이 필요합니다.", "FORBIDDEN");
  return { ...user, role: "ADMIN" };
}
