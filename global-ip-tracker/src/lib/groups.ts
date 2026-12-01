import { prisma } from "@/lib/prisma";
import { ApiError } from "@/lib/api";
import { colorForMember } from "@/lib/utils";
import type { MemberRole } from "@prisma/client";

export interface MemberView {
  userId: string;
  nickname: string;
  image: string | null;
  role: MemberRole;
  joinedAt: Date;
  color: string;
  isMe: boolean;
  online: boolean;
  sharing: boolean;
  latitude: number | null;
  longitude: number | null;
  accuracy: number | null;
  lastSeenAt: Date | null;
}

export async function requireMembership(userId: string, groupId: string) {
  const membership = await prisma.groupMember.findUnique({
    where: { groupId_userId: { groupId, userId } },
    include: { group: true },
  });
  if (!membership) throw new ApiError(403, "이 그룹의 멤버가 아닙니다.", "NOT_A_MEMBER");
  return membership;
}

export function canManage(role: MemberRole): boolean {
  return role === "OWNER" || role === "ADMIN";
}

/**
 * Builds the member list with stable per-group colors.
 * The requesting user is always index 0 (red), everyone else follows by join order.
 */
export async function buildMemberViews(groupId: string, viewerId: string, onlineWindowSec = 90): Promise<MemberView[]> {
  const members = await prisma.groupMember.findMany({
    where: { groupId },
    include: {
      user: { select: { id: true, nickname: true, image: true, blocked: true } },
    },
    orderBy: [{ joinedAt: "asc" }],
  });
  const locations = await prisma.groupLocation.findMany({ where: { groupId } });
  const locationByUser = new Map(locations.map((loc) => [loc.userId, loc]));
  const onlineCutoff = Date.now() - onlineWindowSec * 1000;

  const sorted = [...members].sort((a, b) => {
    if (a.userId === viewerId) return -1;
    if (b.userId === viewerId) return 1;
    return a.joinedAt.getTime() - b.joinedAt.getTime();
  });

  return sorted.map((member, index) => {
    const loc = locationByUser.get(member.userId);
    const lastSeenAt = loc?.updatedAt ?? null;
    return {
      userId: member.userId,
      nickname: member.user.nickname,
      image: member.user.image,
      role: member.role,
      joinedAt: member.joinedAt,
      color: colorForMember(index),
      isMe: member.userId === viewerId,
      online: lastSeenAt ? lastSeenAt.getTime() >= onlineCutoff : false,
      sharing: Boolean(loc?.sharing),
      latitude: loc?.latitude ?? null,
      longitude: loc?.longitude ?? null,
      accuracy: loc?.accuracy ?? null,
      lastSeenAt,
    };
  });
}
