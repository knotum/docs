import { describe, expect, it } from "vitest";
import { formatDiagnostic } from "@/lib/product-docs/diagnostics";
import {
  encodeUrlPart,
  githubUrl,
  resolvePageLinks,
  rewriteLinks,
  type LinkContext,
  type ListedPage,
  type RenderTarget,
} from "@/lib/product-docs/links";
import { analyzePage, type LinkOccurrence, type LinkUse } from "@/lib/product-docs/markdown";
import { resolveAssetUrl } from "@/lib/product-docs/resolve-url";
import { FileIndex, type FileEntry } from "@/lib/product-docs/snapshot";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const PRODUCT = "sheetsmith";
const INDEX = "docs/public/index.md";
const TEXT_MATH = "docs/public/text-math.md";
const GUIDES = "docs/public/guides/index.md";

const entries: FileEntry[] = [
  ...[
    INDEX,
    TEXT_MATH,
    GUIDES,
    "docs/public/draft.md",
    "docs/public/diagram.png",
    "docs/public/assets/plot.png",
    "docs/public/assets/manual.pdf",
    "docs/dev/architecture.md",
    "docs/My Guide (draft).md",
    "docs/a&copy;b.md",
    "README.md",
    "schema/config.v1.json",
  ].map((path): FileEntry => ({ path, kind: "file", size: 10 })),
  { path: "docs/link.md", kind: "symlink", size: 0 },
  { path: "vendor/lib", kind: "submodule", size: 0 },
];

const pages = new Map<string, ListedPage>([
  [INDEX, { url: "/sheetsmith", anchors: new Set(["start", "next-steps"]) }],
  [TEXT_MATH, { url: "/sheetsmith/text-math", anchors: new Set(["text-math", "formulas"]) }],
  [GUIDES, { url: "/sheetsmith/guides", anchors: new Set(["guides"]) }],
]);

const markdown = new Map<string, Set<string>>([
  ["README.md", new Set(["sheetsmith", "quickstart"])],
  ["docs/dev/architecture.md", new Set(["student-output"])],
  ["docs/public/draft.md", new Set(["draft"])],
]);

const context: LinkContext = {
  repository: "knotum/sheetsmith",
  commit: COMMIT,
  files: new FileIndex(entries),
  pages,
  markdownAnchors: async (path) => {
    const anchors = markdown.get(path);
    if (!anchors) throw new Error(`not Markdown: ${path}`);
    return anchors;
  },
};

function occurrence(url: string, uses: LinkUse[] = ["link"]): LinkOccurrence {
  return {
    kind: uses.includes("image") ? "image" : "link",
    url,
    uses,
    line: 3,
    column: 7,
    range: { start: 0, end: url.length },
  };
}

async function resolve(url: string, options: { from?: string; uses?: LinkUse[] } = {}) {
  const result = await resolvePageLinks(
    options.from ?? INDEX,
    [occurrence(url, options.uses)],
    context,
  );
  return {
    target: result.links[0]?.target,
    code: result.diagnostics[0]?.code,
    message: result.diagnostics[0]?.message ?? "",
    diagnostic: result.diagnostics[0],
  };
}

const blob = `https://github.com/knotum/sheetsmith/blob/${COMMIT}`;

describe("resolvePageLinks", () => {
  it("follows the specification examples", async () => {
    expect((await resolve("text-math.md#formulas")).target).toEqual({
      kind: "page",
      sourcePath: TEXT_MATH,
      url: "/sheetsmith/text-math",
      fragment: "formulas",
    });
    expect((await resolve("../../README.md#quickstart")).target).toEqual({
      kind: "repository",
      sourcePath: "README.md",
      url: `${blob}/README.md#quickstart`,
    });
    expect((await resolve("../dev/architecture.md#student-output")).target).toEqual({
      kind: "repository",
      sourcePath: "docs/dev/architecture.md",
      url: `${blob}/docs/dev/architecture.md#student-output`,
    });
  });

  it.each([
    ["guides/index.md", INDEX, "/sheetsmith/guides"],
    ["./text-math.md", INDEX, "/sheetsmith/text-math"],
    ["../index.md", GUIDES, "/sheetsmith"],
    ["../guides/./index.md", GUIDES, "/sheetsmith/guides"],
    ["text%2Dmath.md", INDEX, "/sheetsmith/text-math"],
  ])("links %s from %s to a listed page", async (url, from, pageUrl) => {
    expect((await resolve(url, { from })).target).toMatchObject({ kind: "page", url: pageUrl });
  });

  it("resolves fragment-only links against the current page", async () => {
    expect((await resolve("#start")).target).toEqual({ kind: "fragment", fragment: "start" });
    expect((await resolve("#formulas", { from: TEXT_MATH })).target).toEqual({
      kind: "fragment",
      fragment: "formulas",
    });
  });

  it.each([
    ["#", { kind: "fragment", fragment: "" }],
    ["#top", { kind: "fragment", fragment: "top" }],
    ["text-math.md#", { kind: "page", fragment: "" }],
    ["text-math.md#Top", { kind: "page", fragment: "Top" }],
    ["../../README.md#top", { kind: "repository" }],
  ])("accepts %s as the top of the document", async (url, target) => {
    expect((await resolve(url)).target).toMatchObject(target);
  });

  it("explains http literals that GitHub turns into links", async () => {
    const result = await resolvePageLinks(
      INDEX,
      [{ ...occurrence("http://www.knotum.io"), kind: "literal", range: undefined }],
      context,
    );

    expect(result.diagnostics[0]?.message).toBe(
      'The bare address becomes the link "http://www.knotum.io". Write "https://www.knotum.io" instead.',
    );
  });

  it("rejects definitions that nothing references", async () => {
    const result = await resolvePageLinks(
      INDEX,
      [{ ...occurrence("assets/plot.png"), kind: "definition", uses: [] }],
      context,
    );

    expect(result.links).toEqual([]);
    expect(result.diagnostics.map((d) => `${d.severity}:${d.code}`)).toEqual([
      "error:link/unused-definition",
    ]);
  });

  it("decodes percent-encoded fragments before checking them", async () => {
    expect((await resolve("text-math.md#formul%61s")).target).toMatchObject({
      fragment: "formulas",
    });
  });

  it.each([
    ["../../schema/config.v1.json", `${blob}/schema/config.v1.json`],
    ["../../schema/config.v1.json#L10-L20", `${blob}/schema/config.v1.json#L10-L20`],
    ["draft.md#draft", `${blob}/docs/public/draft.md#draft`],
    ["diagram.png", `${blob}/docs/public/diagram.png`],
    ["../link.md", `${blob}/docs/link.md`],
    ["<../My Guide (draft).md>", `${blob}/docs/My%20Guide%20%28draft%29.md`],
    ["../My%20Guide%20(draft).md", `${blob}/docs/My%20Guide%20%28draft%29.md`],
  ])("links the repository file %s on GitHub at the full SHA", async (written, url) => {
    const destination = written.replace(/^<(.*)>$/, "$1");
    expect((await resolve(destination)).target).toMatchObject({ kind: "repository", url });
  });

  it.each([
    ["assets/plot.png", ["image"]],
    ["assets/plot.png", ["link"]],
    ["assets/manual.pdf", ["link"]],
  ] as const)("hands %s used as %j to the asset rules", async (url, uses) => {
    expect((await resolve(url, { uses: [...uses] })).target).toEqual({
      kind: "asset",
      sourcePath: `docs/public/${url}`,
    });
  });

  it.each(["https://example.com/a?b=c#d", "mailto:team@example.com"])(
    "keeps the external URL %s",
    async (url) => {
      expect((await resolve(url)).target).toEqual({ kind: "external", url });
    },
  );

  it.each([
    ["", "link/empty-destination"],
    ["missing.md", "link/missing-target"],
    ["assets/missing.png", "link/missing-target"],
    ["Text-Math.md", "link/missing-target"],
    ["../../vendor/lib", "link/missing-target"],
    ["../../../outside.md", "link/outside-repository"],
    ["/README.md", "link/absolute-path"],
    ["//example.com/a", "link/unsupported-scheme"],
    ["http://example.com", "link/insecure-url"],
    ["javascript:alert(1)", "link/unsupported-scheme"],
    ["data:text/html,hi", "link/unsupported-scheme"],
    ["file:///etc/passwd", "link/unsupported-scheme"],
    ["https://exa mple.com", "link/invalid-url"],
    ["https:text-math.md", "link/invalid-url"],
    ["https:/example.com", "link/invalid-url"],
    ["guides/", "link/directory"],
    ["guides", "link/directory"],
    ["../dev", "link/directory"],
    ["..", "link/directory"],
    ["text-math.md?plain=1", "link/query"],
    ["%E0%A4%A.md", "link/invalid-url"],
    ["guides%2Findex.md", "link/invalid-url"],
    ["guides\\index.md", "link/invalid-url"],
    ["#nowhere", "link/unresolved-anchor"],
    ["text-math.md#missing", "link/unresolved-anchor"],
    ["../../README.md#install", "link/unresolved-anchor"],
    ["../../schema/config.v1.json#definitions", "link/unverifiable-anchor"],
    ["../link.md#top", "link/unverifiable-anchor"],
    ["assets/plot.png#detail", "link/asset-fragment"],
  ])("rejects %j with %s", async (url, code) => {
    expect((await resolve(url)).code).toBe(code);
  });

  it.each([
    ["text-math.md", "link/image-not-asset"],
    ["#start", "link/image-not-asset"],
    ["../../README.md", "link/image-not-asset"],
    ["diagram.png", "link/image-not-asset"],
    ["https://example.com/plot.png", "link/external-image"],
  ])("rejects the image %s outside the assets directory", async (url, code) => {
    expect((await resolve(url, { uses: ["image"] })).code).toBe(code);
  });

  it("reports where the link is and what it resolved to", async () => {
    const result = await resolve("../missing.md");

    expect(result.diagnostic).toMatchObject({
      severity: "error",
      file: INDEX,
      line: 3,
      column: 7,
    });
    expect(result.message).toBe(
      '"../missing.md" resolves to docs/missing.md, which does not exist at commit 0123456.',
    );
  });

  it("suggests the anchor when only the case differs", async () => {
    expect((await resolve("text-math.md#Formulas")).message).toContain('Did you mean "#formulas"?');
  });

  it("resolves the valid links of a page and reports the rest", async () => {
    const result = await resolvePageLinks(
      INDEX,
      [occurrence("text-math.md"), occurrence("missing.md"), occurrence("#start")],
      context,
    );

    expect(result.links.map((link) => link.target.kind)).toEqual(["page", "fragment"]);
    expect(result.diagnostics.map((d) => d.code)).toEqual(["link/missing-target"]);
  });
});

describe("rewriteLinks", () => {
  const source = [
    "# Start",
    "",
    'See [formulas](text-math.md#formulas), [top](#start) and [quickstart](../../README.md#quickstart "Readme").',
    "",
    "![Plot](assets/plot.png) and the [manual][m] or <https://example.com/x> and [site](https://example.com/y).",
    "",
    "Inline `[keep](text-math.md)` stays.",
    "",
    "```md",
    "[keep](missing.md)",
    "```",
    "",
    "[m]: <assets/manual.pdf> 'Manual'",
    "",
  ].join("\n");

  async function render(mode: RenderTarget["mode"]): Promise<string> {
    const analysis = analyzePage(source, INDEX);
    const { links, diagnostics } = await resolvePageLinks(INDEX, analysis.links, context);
    expect(diagnostics).toEqual([]);

    return rewriteLinks(analysis.source, links, {
      mode,
      origin: "https://docs.knotum.io",
      pageUrl: "/sheetsmith",
      assetUrl: (path) => resolveAssetUrl(PRODUCT, path.slice("docs/public/".length)),
    });
  }

  it("uses site-relative URLs on the website", async () => {
    expect(await render("site")).toBe(
      [
        "# Start",
        "",
        `See [formulas](/sheetsmith/text-math#formulas), [top](#start) and [quickstart](${blob}/README.md#quickstart "Readme").`,
        "",
        "![Plot](/sheetsmith/assets/plot.png) and the [manual][m] or <https://example.com/x> and [site](https://example.com/y).",
        "",
        "Inline `[keep](text-math.md)` stays.",
        "",
        "```md",
        "[keep](missing.md)",
        "```",
        "",
        "[m]: </sheetsmith/assets/manual.pdf> 'Manual'",
        "",
      ].join("\n"),
    );
  });

  it("uses absolute URLs in Markdown and AI exports", async () => {
    const output = await render("export");

    expect(output).toContain("[formulas](https://docs.knotum.io/sheetsmith/text-math#formulas)");
    expect(output).toContain("[top](https://docs.knotum.io/sheetsmith#start)");
    expect(output).toContain(`[quickstart](${blob}/README.md#quickstart "Readme")`);
    expect(output).toContain("![Plot](https://docs.knotum.io/sheetsmith/assets/plot.png)");
    expect(output).toContain("[m]: <https://docs.knotum.io/sheetsmith/assets/manual.pdf> 'Manual'");
    expect(output).toContain("<https://example.com/x>");
    expect(output).toContain("[keep](missing.md)");
  });

  it("refuses to rewrite a link without a destination range", () => {
    expect(() =>
      rewriteLinks("x", [{ occurrence: { ...occurrence("a.md"), range: undefined }, target: { kind: "fragment", fragment: "a" } }], {
        mode: "site",
        origin: "https://docs.knotum.io",
        pageUrl: "/sheetsmith",
        assetUrl: (path) => path,
      }),
    ).toThrow(/without a destination range/);
  });
});

describe("URL encoding", () => {
  it("encodes characters that would break a URL or a Markdown destination", () => {
    expect(encodeUrlPart("My Guide (draft)<1>\\%")).toBe("My%20Guide%20%28draft%29%3C1%3E%5C%25");
    expect(encodeUrlPart("über-uns_v1.2~x")).toBe("über-uns_v1.2~x");
  });

  it("builds pinned GitHub URLs", () => {
    expect(githubUrl("knotum/sheetsmith", COMMIT, "docs/a b.md", "c d")).toBe(
      `${blob}/docs/a%20b.md#c%20d`,
    );
  });
});

describe("links after review", () => {
  it("encodes & so a file name cannot turn into a character reference", async () => {
    const { target } = await resolve("../a&copy;b.md");

    expect(target).toMatchObject({
      kind: "repository",
      url: `${blob}/docs/a%26copy;b.md`,
    });
    expect(encodeUrlPart("x&sol;..&sol;evil.md")).toBe("x%26sol;..%26sol;evil.md");
  });

  it("encodes asset URLs", () => {
    expect(resolveAssetUrl(PRODUCT, "assets/a b#c(1).png")).toBe(
      "/sheetsmith/assets/a%20b%23c%281%29.png",
    );
  });

  it("encodes invisible characters and keeps letters readable", () => {
    expect(encodeUrlPart("ü\u200b\u202e\u2028")).toBe("ü%E2%80%8B%E2%80%AE%E2%80%A8");
  });

  it("rejects a reference-style image that points to a page", async () => {
    const analysis = analyzePage("# T\n\n![b][m]\n\n[m]: text-math.md\n", INDEX);
    const result = await resolvePageLinks(INDEX, analysis.links, context);

    expect(result.diagnostics.map((d) => d.code)).toEqual(["link/image-not-asset"]);
  });

  it("reports a Markdown target that cannot be read", async () => {
    const result = await resolve("../link.md#section");

    expect(result.code).toBe("link/unverifiable-anchor");
  });

  it("reports a Markdown file whose anchors cannot be collected", async () => {
    const result = await resolvePageLinks(INDEX, [occurrence("draft.md#draft")], {
      ...context,
      markdownAnchors: async () => {
        throw new Error("unreadable");
      },
    });

    expect(result.diagnostics.map((d) => d.code)).toEqual(["link/unverifiable-anchor"]);
  });

  it.each(["JavaScript:alert(1)", "DATA:text/html,x", "HTTP://example.com"])(
    "rejects the scheme of %s in any case",
    async (url) => {
      expect((await resolve(url)).code).toMatch(
        /^link\/(unsupported-scheme|insecure-url)$/,
      );
    },
  );

  it.each([
    ["\\text-math.md", "link/absolute-path"],
    ["guides\\index.md", "link/invalid-url"],
    ["guides%5Cindex.md", "link/invalid-url"],
  ])("rejects the backslash in %s", async (url, code) => {
    expect((await resolve(url)).code).toBe(code);
  });

  it.each([
    ["guides%2Findex.md", 'percent-encoded "/"'],
    ["text-math.md/", "is a file. Remove the trailing"],
    ["missing/", "does not exist at commit 0123456"],
    ["guides/", "resolves to the directory docs/public/guides"],
  ])("names the real problem of %s", async (url, text) => {
    expect((await resolve(url)).message).toContain(text);
  });

  it.each(["#L0", "#L20-L10", "#L3-L0"])(
    "rejects the line anchor %s",
    async (fragment) => {
      const result = await resolve(`../../schema/config.v1.json${fragment}`);

      expect(result.code).toBe("link/unverifiable-anchor");
    },
  );

  it("prints a finding about a destination with a line break on one line", async () => {
    const result = await resolve("missing\n::error::x.md");

    expect(result.message).toContain('"missing\\n::error::x.md"');
    expect(formatDiagnostic(result.diagnostic!)).not.toContain("\n");
  });
});
