import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import proxy, { config } from "@/proxy";

// The pins of the site change with every release.
vi.mock("../product-docs.json", () => ({
  default: { products: [{ repository: "knotum/gadgets", commit: "0".repeat(40) }] },
}));

const product = "gadgets";

/** Where the proxy sends a request for `path`, or `undefined` when it passes it on. */
function rewritten(path: string, accept = "text/markdown"): string | undefined {
  const response = proxy(
    new NextRequest(`https://docs.example.com${path}`, { headers: { accept } }),
  );
  const target = response.headers.get("x-middleware-rewrite");
  return target === null ? undefined : new URL(target).pathname;
}

describe("the Markdown negotiation", () => {
  it("keeps the language prefix when negotiating German pages", () => {
    expect(rewritten("/de/gadgets")).toBe("/llms.mdx/de/gadgets.md");
    expect(rewritten("/de/gadgets/release-0.1")).toBe("/llms.mdx/de/gadgets/release-0.1.md");
    expect(rewritten("/de/gadgets/tools/drill/")).toBe("/llms.mdx/de/gadgets/tools/drill.md");
    expect(rewritten("/de/gadgets", "text/html")).toBeUndefined();
    expect(rewritten("/de/gadgets/assets/manual.pdf")).toBeUndefined();
    expect(rewritten("/de/gadgets/tools/drill.md")).toBeUndefined();
    expect(rewritten("/de/gadgets/llms-full.txt")).toBeUndefined();
    expect(rewritten("/de/llms.txt")).toBeUndefined();
    expect(rewritten("/de/unknown")).toBeUndefined();
  });

  it("answers a page with its Markdown when the client prefers Markdown", () => {
    expect(rewritten(`/${product}`)).toBe(`/llms.mdx/${product}.md`);
    expect(rewritten(`/${product}/`)).toBe(`/llms.mdx/${product}.md`);
    expect(rewritten(`/${product}/guides/first`)).toBe(`/llms.mdx/${product}/guides/first.md`);
    expect(rewritten(`/${product}`, "text/html")).toBeUndefined();
    expect(rewritten(`/${product}`, "*/*")).toBeUndefined();
  });

  it("treats a page name with a dot and a page named assets as pages", () => {
    expect(rewritten(`/${product}/release-0.1`)).toBe(`/llms.mdx/${product}/release-0.1.md`);
    expect(rewritten(`/${product}/assets`)).toBe(`/llms.mdx/${product}/assets.md`);
  });

  it("leaves assets, explicit exports and other paths alone", () => {
    expect(rewritten(`/${product}/assets/diagram.png`)).toBeUndefined();
    expect(rewritten(`/${product}/assets/notes/readme.md`)).toBeUndefined();
    expect(rewritten(`/${product}/guides/first.md`)).toBeUndefined();
    expect(rewritten(`/${product}/llms.txt`)).toBeUndefined();
    expect(rewritten("/unknown-product/page")).toBeUndefined();
  });

  it("runs for every page path, also below a product named api", () => {
    // Next.js anchors a matcher at both ends of the path.
    const matcher = new RegExp(`^${config.matcher[0]}$`);

    for (const path of ["/gadgets", "/gadgets/release-0.1", "/api", "/api/assembly", "/api/search/syntax"]) {
      expect(path).toMatch(matcher);
    }
    for (const path of ["/_next/static/chunk.js", "/og/docs/gadgets/image.png", "/api/search", "/health", "/"]) {
      expect(path).not.toMatch(matcher);
    }
  });
});
