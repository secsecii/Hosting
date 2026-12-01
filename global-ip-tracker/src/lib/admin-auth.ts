/**
 * Admin authentication (v3.1.0).
 *
 * Two independent doors lead to the admin console:
 *   1. a signed-in account whose database role is ADMIN (Auth.js session), and
 *   2. the admin passcode (server-side default, override with ADMIN_PASSCODE).
 *
 * The passcode is checked on the server only; the browser receives an
 * HMAC-signed, HttpOnly session cookie (`gip_admin`) with an expiry. Both the
 * Next route handlers and the middleware-style checks use Web Crypto, so the
 * helpers work in Node and Edge runtimes alike.
 *
 * Every admin API accepts either door (`requireAdminAccess`). Passcode sessions
 * are attributed in the audit log as `passcode-admin@local`, with a null actor
 * id, because no user row backs them.
 */

import { cookies } from "next/headers";
import { ApiError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { getSessionUser, type SessionUser } from "@/lib/session";
import { ADMIN_COOKIE } from "@/lib/access-token";

export { ADMIN_COOKIE };
export const ADMIN_MAX_AGE_SEC = 8 * 60 * 60; // 8 hours
export const DEFAULT_ADMIN_PASSCODE = "20130320";
export const PASSCODE_ADMIN_EMAIL = "passcode-admin@local";

const encoder = new TextEncoder();

function toBase64Url(bytes: ArrayBuffer): string {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function hmac(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
  return toBase64Url(signature);
}

function secretOf(): string {
  return (
    process.env.ADMIN_TOKEN_SECRET ??
    process.env.AUTH_SECRET ??
    process.env.NEXTAUTH_SECRET ??
    "gip-local-admin-secret"
  );
}

/** The configured admin passcode (server-only). */
export function adminPasscode(): string {
  const configured = process.env.ADMIN_PASSCODE?.trim();
  return configured && configured.length > 0 ? configured : DEFAULT_ADMIN_PASSCODE;
}

/** Constant-time passcode comparison. */
export function isValidAdminPasscode(input: string): boolean {
  const expected = adminPasscode();
  if (input.length !== expected.length) return false;
  let diff = 0;
  for (let index = 0; index < expected.length; index += 1) {
    diff |= input.charCodeAt(index) ^ expected.charCodeAt(index);
  }
  return diff === 0;
}

/** `exp.signature` — exp is a unix timestamp in seconds. */
export async function signAdminToken(ttlSec = ADMIN_MAX_AGE_SEC): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  const signature = await hmac(secretOf(), `gip-admin:${exp}`);
  return `${exp}.${signature}`;
}

export async function verifyAdminToken(token: string | undefined | null): Promise<boolean> {
  if (!token) return false;
  const [expRaw, signature] = token.split(".");
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || !signature) return false;
  if (exp * 1000 < Date.now()) return false;
  const expected = await hmac(secretOf(), `gip-admin:${exp}`);
  if (expected.length !== signature.length) return false;
  let diff = 0;
  for (let index = 0; index < expected.length; index += 1) {
    diff |= expected.charCodeAt(index) ^ signature.charCodeAt(index);
  }
  return diff === 0;
}

export interface AdminPrincipal {
  /** Account id for role-based admins, null for a passcode session. */
  id: string | null;
  email: string;
  nickname: string;
  viaPasscode: boolean;
  session: SessionUser | null;
}

export async function hasAdminPasscode(): Promise<boolean> {
  return verifyAdminToken(cookies().get(ADMIN_COOKIE)?.value);
}

/**
 * Resolves an admin caller through either door. Throws 401 when neither is
 * present so the client can show the passcode form.
 */
export async function requireAdminAccess(): Promise<AdminPrincipal> {
  let session: SessionUser | null = null;
  try {
    session = await getSessionUser();
  } catch {
    session = null;
  }

  if (session?.role === "ADMIN") {
    // Re-read the role so a revoked admin loses access immediately.
    const row = await prisma.user.findUnique({ where: { id: session.id }, select: { role: true } });
    if (row?.role === "ADMIN") {
      return {
        id: session.id,
        email: session.email,
        nickname: session.nickname,
        viaPasscode: false,
        session,
      };
    }
  }

  if (await hasAdminPasscode()) {
    return {
      id: null,
      email: PASSCODE_ADMIN_EMAIL,
      nickname: "PASSCODE ADMIN",
      viaPasscode: true,
      session,
    };
  }

  throw new ApiError(401, "관리자 로그인이 필요합니다. 관리자 암호를 입력하세요.", "ADMIN_AUTH_REQUIRED");
}

/** Shape accepted by the audit writer. */
export function auditActor(principal: AdminPrincipal): { id: string | null; email: string; nickname?: string } {
  return { id: principal.id, email: principal.email, nickname: principal.nickname };
}

/** Human-readable label for audit rows and exports. */
export function adminLabel(principal: AdminPrincipal): string {
  return principal.viaPasscode ? "PASSCODE ADMIN" : principal.nickname || principal.email;
}
