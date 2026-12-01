/**
 * Site access passcode — signed cookie helpers.
 *
 * The passcode itself never leaves the server: the browser only receives an
 * HMAC-signed token with an expiry. The same helpers run in Node (route handler)
 * and in the Edge runtime (middleware) via Web Crypto.
 */

export const ACCESS_COOKIE = "gip_access";
export const ACCESS_MAX_AGE_SEC = 12 * 60 * 60; // 12 hours

/** v3.1.0 — admin approval of a queue ticket. */
export const APPROVED_COOKIE = "gip_approved";
/** v3.1.0 — the visitor's waiting-queue ticket id (HttpOnly). */
export const QUEUE_COOKIE = "gip_queue";
export const APPROVED_MAX_AGE_SEC = 12 * 60 * 60; // 12 hours

/** The admin passcode cookie. Re-exported so Edge code needs a single import. */
export const ADMIN_COOKIE = "gip_admin";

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

function secretOf(explicit?: string): string {
  return explicit ?? process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET ?? "gip-local-access-secret";
}

/** `exp.signature` — exp is a unix timestamp in seconds. */
export async function signAccessToken(secret = secretOf(), ttlSec = ACCESS_MAX_AGE_SEC): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  const signature = await hmac(secret, `gip-access:${exp}`);
  return `${exp}.${signature}`;
}

async function signatureMatches(secret: string, payload: string, signature: string): Promise<boolean> {
  const expected = await hmac(secret, payload);
  // Constant-time-ish comparison (tokens are fixed length).
  if (expected.length !== signature.length) return false;
  let diff = 0;
  for (let index = 0; index < expected.length; index += 1) {
    diff |= expected.charCodeAt(index) ^ signature.charCodeAt(index);
  }
  return diff === 0;
}

export async function verifyAccessToken(token: string | undefined | null, secret = secretOf()): Promise<boolean> {
  if (!token) return false;
  const [expRaw, signature] = token.split(".");
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || !signature) return false;
  if (exp * 1000 < Date.now()) return false;
  return signatureMatches(secret, `gip-access:${exp}`, signature);
}

/** The admin passcode cookie, verified with the same HMAC scheme. */
export async function verifyAdminToken(token: string | undefined | null, secret = secretOf()): Promise<boolean> {
  if (!token) return false;
  const [expRaw, signature] = token.split(".");
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || !signature) return false;
  if (exp * 1000 < Date.now()) return false;
  return signatureMatches(secret, `gip-admin:${exp}`, signature);
}

export interface ApprovalInfo {
  valid: boolean;
  ticketId: string | null;
  premium: boolean;
}

/**
 * Admin approval token: `ticketId.premium.exp.signature`.
 *
 * Only an admin API can mint one (it holds no secret of its own, but the payload
 * is signed server-side), so the browser cannot upgrade itself to premium or
 * invent an approval by editing the cookie.
 */
export async function signApprovalToken(
  ticketId: string,
  premium: boolean,
  secret = secretOf(),
  ttlSec = APPROVED_MAX_AGE_SEC,
): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  const signature = await hmac(secret, `gip-approved:${ticketId}:${premium ? 1 : 0}:${exp}`);
  return `${ticketId}.${premium ? 1 : 0}.${exp}.${signature}`;
}

export async function verifyApprovalToken(
  token: string | undefined | null,
  secret = secretOf(),
): Promise<ApprovalInfo> {
  const empty: ApprovalInfo = { valid: false, ticketId: null, premium: false };
  if (!token) return empty;
  const parts = token.split(".");
  if (parts.length !== 4) return empty;
  const [ticketId, premiumRaw, expRaw, signature] = parts;
  const exp = Number(expRaw);
  if (!ticketId || !Number.isFinite(exp) || !signature) return empty;
  if (exp * 1000 < Date.now()) return empty;
  const premium = premiumRaw === "1";
  const matches = await signatureMatches(secret, `gip-approved:${ticketId}:${premium ? 1 : 0}:${exp}`, signature);
  if (!matches) return empty;
  return { valid: true, ticketId, premium };
}
