import { NextResponse, type NextRequest } from "next/server";
import { ACCESS_COOKIE, verifyAccessToken } from "@/lib/access-token";

/**
 * Site entry lock. Every page requires the access passcode; APIs, Next assets,
 * the unlock screen and the standalone preview stay reachable so the unlock form
 * itself can work.
 */
export async function middleware(request: NextRequest) {
  const token = request.cookies.get(ACCESS_COOKIE)?.value;
  if (await verifyAccessToken(token)) return NextResponse.next();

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
