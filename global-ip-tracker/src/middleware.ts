import { NextResponse, type NextRequest } from "next/server";
import {
  ACCESS_COOKIE,
  ADMIN_COOKIE,
  APPROVED_COOKIE,
  verifyAccessToken,
  verifyAdminToken,
  verifyApprovalToken,
} from "@/lib/access-token";

/**
 * Site entry lock (v3.1.0).
 *
 * A browser may see a page when it holds any of the three doors:
 *   • `gip_access`   — the site passcode (kept for the owner / direct links),
 *   • `gip_approved` — an admin approved this visitor's queue ticket,
 *   • `gip_admin`    — the admin passcode session (owner bypass, e.g. /admin).
 *
 * APIs, Next assets, the unlock screen and the standalone preview stay reachable
 * so the unlock and queue screens themselves can work.
 */
export async function middleware(request: NextRequest) {
  const jar = request.cookies;

  if (await verifyAccessToken(jar.get(ACCESS_COOKIE)?.value)) return NextResponse.next();
  if (await verifyAdminToken(jar.get(ADMIN_COOKIE)?.value)) return NextResponse.next();
  const approval = await verifyApprovalToken(jar.get(APPROVED_COOKIE)?.value);
  if (approval.valid) return NextResponse.next();

  const url = request.nextUrl.clone();
  const next = `${request.nextUrl.pathname}${request.nextUrl.search}`;
  url.pathname = "/unlock";
  url.search = "";
  if (next && next !== "/") url.searchParams.set("next", next);
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|unlock|standalone-preview\\.html|favicon\\.ico).*)"],
};
