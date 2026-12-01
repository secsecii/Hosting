/**
 * Site access passcode — signed cookie helpers.
 *
 * The passcode itself never leaves the server: the browser only receives an
 * HMAC-signed token with an expiry. The same helpers run in Node (route handler)
 * and in the Edge runtime (middleware) via Web Crypto.
 */

export const ACCESS_COOKIE = "gip_access";
export const ACCESS_MAX_AGE_SEC = 12 * 60 * 60; // 12 hours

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

export async function verifyAccessToken(token: string | undefined | null, secret = secretOf()): Promise<boolean> {
  if (!token) return false;
  const [expRaw, signature] = token.split(".");
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || !signature) return false;
  if (exp * 1000 < Date.now()) return false;
  const expected = await hmac(secret, `gip-access:${exp}`);
  // Constant-time-ish comparison (tokens are fixed length).
  if (expected.length !== signature.length) return false;
  let diff = 0;
  for (let index = 0; index < expected.length; index += 1) {
    diff |= expected.charCodeAt(index) ^ signature.charCodeAt(index);
  }
  return diff === 0;
}
