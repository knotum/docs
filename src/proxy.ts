import { NextRequest, NextResponse } from "next/server";
import { isMarkdownPreferred } from "fumadocs-core/negotiation";
import { withoutLocale } from "./lib/product-docs/locale";
import pins from "../product-docs.json";

/** URL prefixes of the pinned products, such as `sheetsmith`. */
const products = new Set(
  // The type of an empty list in the pin file names no repository.
  (pins.products as { repository: string }[]).map(
    ({ repository }) => repository.split("/")[1],
  ),
);

export const config = {
  // Everything but Next.js internals and the routes that are no pages. A
  // page name may hold a dot and a product may be named `api`, so neither
  // a file extension nor that prefix rules a path out.
  matcher: ["/((?!_next/|og/|api/search$|health$).+)"],
};

/**
 * Answers a request for a product page with its Markdown when the client
 * prefers Markdown over HTML. Assets and explicit `.md` and `.txt`
 * endpoints keep their own responses.
 */
export default function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const [, product, section, file] = withoutLocale(pathname).split("/");

  if (
    !product ||
    !products.has(product) ||
    // A file below `assets`, not a page that is named `assets`.
    (section === "assets" && file) ||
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
