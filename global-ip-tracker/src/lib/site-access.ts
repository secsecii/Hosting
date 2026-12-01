import { cookies } from "next/headers";
import { ACCESS_COOKIE, verifyAccessToken } from "@/lib/access-token";

/** Default passcode; override with SITE_ACCESS_CODE in the environment. */
export const DEFAULT_ACCESS_CODE = "20130320";

export function accessCode(): string {
  const configured = process.env.SITE_ACCESS_CODE?.trim();
  return configured && configured.length > 0 ? configured : DEFAULT_ACCESS_CODE;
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
