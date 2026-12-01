import { MEMBER_COLORS } from "@/lib/constants";

/** GIP-XXXX-XXXX — the ambiguous characters (0/O, 1/I) are left out. */
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function randomIndex(max: number): number {
  // Web Crypto is available in Node 18+, browsers and every edge runtime.
  const buffer = new Uint32Array(1);
  globalThis.crypto.getRandomValues(buffer);
  return buffer[0] % max;
}

export function generateInviteCode(): string {
  const pick = () =>
    Array.from({ length: 4 }, () => ALPHABET[randomIndex(ALPHABET.length)]).join("");
  return `GIP-${pick()}-${pick()}`;
}

export function normalizeInviteCode(raw: string): string {
  const compact = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (compact.length !== 10) return raw.trim().toUpperCase();
  return `GIP-${compact.slice(3, 7)}-${compact.slice(7, 11)}`;
}

export function inviteLink(inviteCode: string, baseUrl?: string): string {
  const base = (baseUrl ?? process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
  return `${base}/join/${encodeURIComponent(inviteCode)}`;
}

/** Distance in metres between two coordinates (Haversine). */
export function distanceMeters(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function colorForMember(index: number): string {
  return MEMBER_COLORS[index % MEMBER_COLORS.length];
}

export function formatRelativeTime(iso: string | Date | null | undefined, now = Date.now()): string {
  if (!iso) return "기록 없음";
  const then = typeof iso === "string" ? new Date(iso).getTime() : iso.getTime();
  const diff = Math.max(0, now - then);
  const sec = Math.floor(diff / 1000);
  if (sec < 10) return "방금 전";
  if (sec < 60) return `${sec}초 전`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}분 전`;
  const hour = Math.floor(min / 60);
  if (hour < 24) return `${hour}시간 전`;
  return `${Math.floor(hour / 24)}일 전`;
}

export function maskIp(ip: string | null | undefined): string {
  if (!ip) return "—";
  if (ip.includes(":")) {
    const parts = ip.split(":").filter(Boolean);
    return `${parts.slice(0, 2).join(":")}:****`;
  }
  const octets = ip.split(".");
  if (octets.length === 4) return `${octets[0]}.${octets[1]}.***.***`;
  return ip;
}
