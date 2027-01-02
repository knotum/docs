import { describe, expect, it } from "vitest";
import { parseManifest, type Manifest } from "@/lib/product-docs/manifest";
import {
  planPublication,
  productSlugFromRepository,
  type PlanResult,
} from "@/lib/product-docs/navigation";
import { FileIndex, type FileEntry } from "@/lib/product-docs/snapshot";

function manifest(pages: unknown[]): Manifest {
  const result = parseManifest(
    JSON.stringify({ title: "Sheetsmith", description: "Worksheets.", pages }),
  );
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.manifest;
}

function files(...paths: string[]): FileIndex {
  return new FileIndex(
    paths.map((path): FileEntry => ({ path, kind: "file", size: 1 })),
  );
}

function publicFiles(...names: string[]): FileIndex {
  return files(...names.map((name) => `docs/public/${name}`));
}

function codes(result: PlanResult): string[] {
  return result.ok ? [] : result.diagnostics.map((d) => d.code);
}

function messages(result: PlanResult): string {
  return result.ok ? "" : result.diagnostics.map((d) => d.message).join("\n");
}

describe("productSlugFromRepository", () => {
  it.each([
    ["knotum/sheetsmith", "sheetsmith"],
    ["knotum/api", "api"],
    ["Knotum/file-tools", "file-tools"],
  ])("derives the prefix of %s", (repository, slug) => {
    expect(productSlugFromRepository(repository)).toBe(slug);
  });

  it.each([
    "sheetsmith",
    "knotum/Sheetsmith",
    "knotum/sheet_smith",
    "knotum/docs.v2",
    "knotum/og",
    "knotum/health",
    "knotum/en",
    "knotum/de",
    "knotum/a/b",
    "knotum/",
  ])("rejects %s", (repository) => {
    expect(productSlugFromRepository(repository)).toBeUndefined();
  });
});

describe("planPublication", () => {
  it("only imports translations when the manifest opts in and has a German entry page", () => {
    const original = manifest(["index.md", "notes.md"]);
    const en = publicFiles("index.md", "notes.md");
    const both = publicFiles("index.md", "notes.md", "de/index.md");
    const english = planPublication(original, "widgets", both);
    if (!english.ok) throw new Error(messages(english));
    expect(english.plan.pages.map((p) => p.url)).toEqual(["/widgets", "/widgets/notes"]);

    const de = { description: "Widgets bauen.", labels: new Map<string, string>() };
    const missing = planPublication({ ...original, de }, "widgets", en);
    expect(codes(missing)).toEqual(["page/missing"]);
    expect(messages(missing)).toContain("docs/public/de/index.md");
    const colliding = manifest(["index.md", { folder: "de", title: "DE", pages: ["index.md"] }]);
    expect(codes(planPublication({ ...colliding, de }, "widgets", both))).toContain(
      "manifest/reserved-folder",
    );
  });

  it("applies the regular file requirement to translated pages", () => {
    const original = manifest(["index.md", "notes.md"]);
    const de = { description: "Widgets bauen.", labels: new Map<string, string>() };
    const snapshot = new FileIndex([
      { path: "docs/public/index.md", kind: "file", size: 1 },
      { path: "docs/public/notes.md", kind: "file", size: 1 },
      { path: "docs/public/de/index.md", kind: "file", size: 1 },
      { path: "docs/public/de/notes.md", kind: "symlink", size: 0 },
    ]);
    const invalid = planPublication({ ...original, de }, "widgets", snapshot);
    expect(codes(invalid)).toEqual(["page/not-regular-file"]);
    expect(messages(invalid)).toContain("docs/public/de/notes.md");
  });

  it("maps the specification example to URLs and navigation", () => {
    const result = planPublication(
      manifest([
        { page: "index.md", title: "Getting started" },
        { group: "Authoring", pages: ["authoring.md", "text-math.md", "figures.md"] },
        { group: "Reference", pages: ["commands.md"] },
      ]),
      "sheetsmith",
      publicFiles("index.md", "authoring.md", "text-math.md", "figures.md", "commands.md"),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.plan.pages.map((page) => [page.url, page.label])).toEqual([
      ["/sheetsmith", "Getting started"],
      ["/sheetsmith/authoring", undefined],
      ["/sheetsmith/text-math", undefined],
      ["/sheetsmith/figures", undefined],
      ["/sheetsmith/commands", undefined],
    ]);
    expect(result.plan.navigation).toEqual([
      { type: "page", sourcePath: "docs/public/index.md" },
      {
        type: "group",
        label: "Authoring",
        children: [
          { type: "page", sourcePath: "docs/public/authoring.md" },
          { type: "page", sourcePath: "docs/public/text-math.md" },
          { type: "page", sourcePath: "docs/public/figures.md" },
        ],
      },
      {
        type: "group",
        label: "Reference",
        children: [{ type: "page", sourcePath: "docs/public/commands.md" }],
      },
    ]);
  });

  it("resolves nested folders and keeps URLs independent of labels", () => {
    const pages = (title: string) => [
      "index.md",
      {
        folder: "guides",
        title,
        pages: [
          "index.md",
          { folder: "printing", title: "Printing", pages: ["copies.md"] },
        ],
      },
    ];
    const index = publicFiles("index.md", "guides/index.md", "guides/printing/copies.md");

    const first = planPublication(manifest(pages("Guides")), "sheetsmith", index);
    const renamed = planPublication(manifest(pages("How-tos")), "sheetsmith", index);

    const urls = (result: PlanResult) => (result.ok ? result.plan.pages.map((p) => p.url) : []);
    expect(urls(first)).toEqual([
      "/sheetsmith",
      "/sheetsmith/guides",
      "/sheetsmith/guides/printing/copies",
    ]);
    expect(urls(renamed)).toEqual(urls(first));
    expect(first.ok && first.plan.navigation[1]).toMatchObject({
      type: "folder",
      label: "Guides",
      path: "guides",
    });
  });

  it("keeps the folder of a group for its pages", () => {
    const result = planPublication(
      manifest([
        "index.md",
        {
          folder: "guides",
          title: "Guides",
          pages: [{ group: "Basics", pages: ["start.md"] }],
        },
      ]),
      "sheetsmith",
      publicFiles("index.md", "guides/start.md"),
    );

    expect(result.ok && result.plan.pages[1]?.sourcePath).toBe(
      "docs/public/guides/start.md",
    );
  });

  it("requires the product entry page at the top level", () => {
    const result = planPublication(
      manifest([
        "start.md",
        { folder: "guides", title: "Guides", pages: ["index.md"] },
      ]),
      "sheetsmith",
      publicFiles("start.md", "guides/index.md"),
    );

    expect(codes(result)).toEqual(["manifest/missing-index"]);
  });

  it("rejects missing pages and non-regular files", () => {
    const index = new FileIndex([
      { path: "docs/public/index.md", kind: "file", size: 1 },
      { path: "docs/public/linked.md", kind: "symlink", size: 0 },
    ]);
    const result = planPublication(
      manifest(["index.md", "missing.md", "linked.md"]),
      "sheetsmith",
      index,
    );

    expect(codes(result)).toEqual(["page/missing", "page/not-regular-file"]);
    expect(messages(result)).toContain("docs/public/missing.md");
  });

  it("rejects a file outside the public directory with the same name", () => {
    const result = planPublication(
      manifest(["index.md"]),
      "sheetsmith",
      files("index.md", "docs/index.md"),
    );

    expect(codes(result)).toEqual(["page/missing"]);
  });

  it("rejects the same page listed twice", () => {
    const result = planPublication(
      manifest(["index.md", { group: "Again", pages: ["index.md"] }]),
      "sheetsmith",
      publicFiles("index.md"),
    );

    expect(codes(result)).toEqual(["url/duplicate"]);
    expect(messages(result)).toContain("a second time");
  });

  it("checks duplicate URLs after resolving index.md", () => {
    const result = planPublication(
      manifest([
        "index.md",
        "guides.md",
        { folder: "guides", title: "Guides", pages: ["index.md"] },
      ]),
      "sheetsmith",
      publicFiles("index.md", "guides.md", "guides/index.md"),
    );

    expect(codes(result)).toEqual(["url/duplicate"]);
    expect(messages(result)).toContain(
      "docs/public/guides/index.md and docs/public/guides.md both claim /sheetsmith/guides",
    );
  });

  it.each([
    ["api", "search.md", "/api/search"],
    ["sheetsmith", "llms.md", undefined],
    ["sheetsmith", "llms.txt.md", "/sheetsmith/llms.txt"],
    ["sheetsmith", "llms-full.txt.md", "/sheetsmith/llms-full.txt"],
    ["sheetsmith", "notes.md.md", "/sheetsmith/notes.md"],
    ["sheetsmith", "notes.mdx.md", "/sheetsmith/notes.mdx"],
  ])("checks %s/%s against platform endpoints", (product, file, reserved) => {
    const result = planPublication(
      manifest(["index.md", file]),
      product,
      publicFiles("index.md", file),
    );

    if (reserved) {
      expect(codes(result)).toEqual(["url/reserved"]);
      expect(messages(result)).toContain(reserved);
    } else {
      expect(result.ok).toBe(true);
    }
  });

  it("reserves the top-level assets folder", () => {
    const result = planPublication(
      manifest(["index.md", { folder: "assets", title: "Assets", pages: ["a.md"] }]),
      "sheetsmith",
      publicFiles("index.md", "assets/a.md"),
    );

    expect(codes(result)).toEqual(["manifest/reserved-folder"]);
  });

  it("allows an assets folder below another folder", () => {
    const result = planPublication(
      manifest([
        "index.md",
        {
          folder: "guides",
          title: "Guides",
          pages: [{ folder: "assets", title: "Assets", pages: ["a.md"] }],
        },
      ]),
      "sheetsmith",
      publicFiles("index.md", "guides/assets/a.md"),
    );

    expect(result.ok).toBe(true);
  });

  it("rejects a folder that is listed twice", () => {
    const result = planPublication(
      manifest([
        "index.md",
        { folder: "guides", title: "Guides", pages: ["a.md"] },
        { folder: "guides", title: "More guides", pages: ["b.md"] },
      ]),
      "sheetsmith",
      publicFiles("index.md", "guides/a.md", "guides/b.md"),
    );

    expect(codes(result)).toEqual(["manifest/duplicate-folder"]);
  });

  it.each(["Sheetsmith", "og", "a--b", ""])(
    "rejects the product prefix %j",
    (product) => {
      const result = planPublication(
        manifest(["index.md"]),
        product,
        publicFiles("index.md"),
      );

      expect(codes(result)[0]).toMatch(/^product\//);
    },
  );
});
