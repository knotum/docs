import { NextRequest, NextResponse } from "next/server";
import { isMarkdownPreferred } from "fumadocs-core/negotiation";
import pins from "../product-docs.json";

/** URL prefixes of the pinned products, such as `sheetsmith`. */
const products = new Set(
  pins.products.map(({ repository }) => repository.split("/")[1]),
);

export const config = {
  // Pages only: no Next.js internals and no paths with a file extension.
  matcher: ["/((?!_next/|og/|api/|health$|.*\\.[^/]*$).+)"],
};

/**
 * Answers a request for a product page with its Markdown when the client
 * prefers Markdown over HTML. Assets and explicit `.md` and `.txt`
 * endpoints keep their own responses.
 */
export default function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const [, product, section] = pathname.split("/");

  if (
    !product ||
    !products.has(product) ||
    section === "assets" ||
    /\.(md|txt)$/.test(pathname) ||
    !isMarkdownPreferred(request)
  ) {
    return NextResponse.next();
  }

  return NextResponse.rewrite(
    new URL(`/llms.mdx${pathname.replace(/\/$/, "")}.md`, request.nextUrl),
    {
      headers: { Vary: "Accept" },
    },
  );
}
