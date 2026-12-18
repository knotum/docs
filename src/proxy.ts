import { NextRequest, NextResponse } from "next/server";
import { isMarkdownPreferred } from "fumadocs-core/negotiation";

export const config = {
  matcher: ["/sheetsmith/:path*", "/api/:path*"],
};

export default function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (
    pathname === "/api/search" ||
    /\.(md|txt)$/.test(pathname) ||
    !isMarkdownPreferred(request)
  ) {
    return NextResponse.next();
  }

  return NextResponse.rewrite(
    new URL(`/llms.mdx${pathname}.md`, request.nextUrl),
    {
      headers: { Vary: "Accept" },
    },
  );
}
