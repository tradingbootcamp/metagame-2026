import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";
import { isBlockedApiKey } from "@/lib/blocked-api-keys";

export async function proxy(request: NextRequest) {
  const key = request.headers.get("x-api-key");
  if (key && (await isBlockedApiKey(key))) {
    return NextResponse.json({ error: "Invalid API key" }, { status: 401 });
  }
  if (!request.nextUrl.pathname.startsWith("/account")) {
    return NextResponse.next();
  }
  // Cookie presence only, for the redirect; every page and action under
  // /account verifies the session for real.
  if (getSessionCookie(request)) return NextResponse.next();
  const login = new URL("/login", request.url);
  const { pathname, search } = request.nextUrl;
  login.searchParams.set("next", pathname + search);
  return NextResponse.redirect(login);
}

export const config = {
  matcher: [
    "/account/:path*",
    { source: "/:path*", has: [{ type: "header", key: "x-api-key" }] },
  ],
};
