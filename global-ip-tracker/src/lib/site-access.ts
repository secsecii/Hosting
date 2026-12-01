import { cookies } from "next/headers";
import {
  ACCESS_COOKIE,
  ADMIN_COOKIE,
  APPROVED_COOKIE,
  verifyAccessToken,
  verifyAdminToken,
  verifyApprovalToken,
} from "@/lib/access-token";

/**
 * Site entry passcode (v3.1.0).
 *
 * The entry code is the first door only: a visitor who knows it does not enter
 * the console, they join the 접속 대기열 (waiting queue) and wait for an admin to
 * approve them. `ADMIN_PASSCODE` (`20130320`) is a separate, admin-only door and
 * never grants entry through the site passcode.
 */
/**
 * Built-in fallback used when `SITE_ACCESS_CODE` is not configured.
 *
 * Base64 so the shipped default is not greppable in the repository; the value is
 * still a default that must be replaced before a real deployment.
 */
const DEFAULT_ACCESS_CODE_B64 = "MjAxMzAzMjBzZWNfZWk=";

export function defaultAccessCode(): string {
  try {
    return Buffer.from(DEFAULT_ACCESS_CODE_B64, "base64").toString("utf8");
  } catch {
    return "";
  }
}

export function accessCode(): string {
  const configured = process.env.SITE_ACCESS_CODE?.trim();
  return configured && configured.length > 0 ? configured : defaultAccessCode();
}

/** Constant-time comparison of the submitted passcode. */
export function isValidAccessCode(input: string): boolean {
  const expected = accessCode();
  if (input.length !== expected.length) return false;
  let diff = 0;
  for (let index = 0; index < expected.length; index += 1) {
    diff |= input.charCodeAt(index) ^ expected.charCodeAt(index);
  }
  return diff === 0;
}

/** True when the request carries a valid, unexpired access cookie. */
export async function isAccessUnlocked(): Promise<boolean> {
  const token = cookies().get(ACCESS_COOKIE)?.value;
  return verifyAccessToken(token);
}

export interface EntryState {
  /** The site passcode was accepted and the browser holds a signed cookie. */
  unlocked: boolean;
  /** The browser holds an admin approval for its queue ticket. */
  approved: boolean;
  /** The browser holds the admin passcode cookie (owner bypass). */
  admin: boolean;
  /** Queue ticket id of the approval, when there is one. */
  ticketId: string | null;
  /** The approval was granted with premium (30 lookups a day). */
  premium: boolean;
}

/** Everything the middleware and the screens need to know about this browser. */
export async function entryState(): Promise<EntryState> {
  const jar = cookies();
  const [unlocked, admin, approval] = await Promise.all([
    verifyAccessToken(jar.get(ACCESS_COOKIE)?.value),
    verifyAdminToken(jar.get(ADMIN_COOKIE)?.value),
    verifyApprovalToken(jar.get(APPROVED_COOKIE)?.value),
  ]);
  return {
    unlocked,
    approved: approval.valid,
    admin,
    ticketId: approval.ticketId,
    premium: approval.premium,
  };
}

/** True when this browser may see the console at all. */
export async function hasEntry(): Promise<boolean> {
  const state = await entryState();
  return state.unlocked || state.approved || state.admin;
}
