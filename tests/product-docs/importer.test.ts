import { describe, expect, it } from "vitest";
import { validateRelease, type ValidationResult } from "@/lib/product-docs/importer";
import { MemorySnapshot } from "@/lib/product-docs/snapshot";
import { COMMIT, fixtureSnapshot } from "./fixture";

async function validateFixture(name: string, repository = `knotum/${name}`) {
  return validateRelease(await fixtureSnapshot(name), { repository });
}

function memory(files: Record<string, string | Uint8Array>, commit = COMMIT) {
  return new MemorySnapshot({ commit, files });
}

const minimal = {
  "docs/public/manifest.json": JSON.stringify({
    title: "Gadgets",
    description: "Example.",
    pages: ["index.md", "guide.md"],
  }),
  "docs/public/index.md": "# Start\n\nRead the [guide](guide.md#setup).\n",
  "docs/public/guide.md": "# Guide\n\n## Setup\n\nBack to [start](index.md).\n",
};

function codes(result: ValidationResult): string[] {
  return result.diagnostics.map((d) => d.code);
}

describe("validateRelease", () => {
  it("validates the synthetic fixture product", async () => {
    const result = await validateFixture("gadgets");

    expect(result.diagnostics).toEqual([]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const { release } = result;
    expect(release).toMatchObject({
      product: "gadgets",
      repository: "knotum/gadgets",
      commit: COMMIT,
      title: "Gadgets",
      description: "Assemble example gadgets from YAML.",
    });
    expect(release.pages.map((p) => [p.url, p.title, p.navigationTitle])).toEqual([
      ["/gadgets", "Assemble your first gadget", "Getting started"],
      ["/gadgets/assembly", "Assembly", "Assembly"],
      ["/gadgets/wiring", "Wiring", "Wiring"],
      ["/gadgets/reference", "Reference overview", "Reference overview"],
      ["/gadgets/reference/commands", "Commands", "Commands"],
    ]);
    expect(release.assets.map((a) => [a.url, a.mediaType])).toEqual([
      ["/gadgets/assets/diagram.png", "image/png"],
      ["/gadgets/assets/example.yaml", "application/yaml"],
      ["/gadgets/assets/manual.pdf", "application/pdf"],
    ]);
  });

  it("links unlisted pages and developer guides externally without publishing them", async () => {
    const result = await validateFixture("gadgets");
    if (!result.ok) throw new Error("expected a valid release");

    const index = result.release.pages[0];
    const targets = index?.links.map((link) => link.target) ?? [];

    expect(result.release.pages.map((p) => p.sourcePath)).not.toContain("docs/public/draft.md");
    expect(targets).toContainEqual({
      kind: "repository",
      sourcePath: "docs/public/draft.md",
      url: `https://github.com/knotum/gadgets/blob/${COMMIT}/docs/public/draft.md`,
    });
    expect(targets).toContainEqual({
      kind: "repository",
      sourcePath: "docs/dev/architecture.md",
      url: `https://github.com/knotum/gadgets/blob/${COMMIT}/docs/dev/architecture.md#rendering-pipeline`,
    });
    expect(result.release.assets.map((a) => a.sourcePath)).not.toContain(
      "docs/public/assets/unused.svg",
    );
  });

  it("reports every page and asset problem of the broken fixture in one pass", async () => {
    const result = await validateFixture("broken");

    expect(result.ok).toBe(false);
    expect(result.diagnostics.map((d) => [d.file, d.line, d.code])).toEqual([
      ["docs/public/figures.md", 3, "asset/unsupported-format"],
      ["docs/public/figures.md", 5, "asset/invalid-use"],
      ["docs/public/index.md", 3, "link/missing-target"],
      ["docs/public/index.md", 3, "link/unresolved-anchor"],
      ["docs/public/index.md", 4, "link/insecure-url"],
      ["docs/public/index.md", 6, "page/raw-html"],
      ["docs/public/untitled.md", 1, "page/missing-title"],
    ]);
  });

  it("returns warnings with a valid release", async () => {
    const result = await validateRelease(
      memory({ ...minimal, "docs/public/guide.md": "# Guide\n\n## Setup\n\n# Second title\n" }),
      { repository: "knotum/gadgets" },
    );

    expect(result.ok).toBe(true);
    expect(result.diagnostics.map((d) => `${d.severity}:${d.code}`)).toEqual([
      "warning:page/multiple-h1",
    ]);
  });

  it.each([
    ["knotum", "release/invalid-repository"],
    ["knotum/Gadgets", "release/invalid-repository"],
  ])("rejects the repository %s", async (repository, code) => {
    expect(codes(await validateRelease(memory(minimal), { repository }))).toEqual([code]);
  });

  it.each(["0123456", "HEAD", "0123456789ABCDEF0123456789ABCDEF01234567"])(
    "rejects the commit %s",
    async (commit) => {
      const result = await validateRelease(memory(minimal, commit), {
        repository: "knotum/gadgets",
      });
      expect(codes(result)).toEqual(["release/invalid-commit"]);
    },
  );

  it("accepts SHA-256 object names", async () => {
    const result = await validateRelease(memory(minimal, "a".repeat(64)), {
      repository: "knotum/gadgets",
    });
    expect(result.ok).toBe(true);
  });

  it("requires a manifest", async () => {
    const withoutManifest = Object.fromEntries(
      Object.entries(minimal).filter(([path]) => !path.endsWith("manifest.json")),
    );
    const result = await validateRelease(memory(withoutManifest), {
      repository: "knotum/gadgets",
    });

    expect(codes(result)).toEqual(["manifest/missing"]);
  });

  it("rejects a manifest that is not UTF-8", async () => {
    const result = await validateRelease(
      memory({ ...minimal, "docs/public/manifest.json": Uint8Array.of(0xff, 0xfe, 0x7b) }),
      { repository: "knotum/gadgets" },
    );

    expect(codes(result)).toEqual(["manifest/invalid-encoding"]);
  });

  it("stops at manifest and URL errors before reading pages", async () => {
    const result = await validateRelease(
      memory({
        ...minimal,
        "docs/public/manifest.json": JSON.stringify({
          title: "Gadgets",
          description: "Example.",
          pages: ["index.md", "guide.md", "missing.md"],
        }),
        "docs/public/index.md": "No title and a [broken](nowhere.md) link.\n",
      }),
      { repository: "knotum/gadgets" },
    );

    expect(codes(result)).toEqual(["page/missing"]);
  });

  it("rejects pages that are not UTF-8 or too large", async () => {
    const result = await validateRelease(
      memory({
        ...minimal,
        "docs/public/index.md": Uint8Array.of(0x23, 0x20, 0xc3, 0x28),
        "docs/public/guide.md": `# Guide\n\n${"x".repeat(1024 * 1024)}`,
      }),
      { repository: "knotum/gadgets" },
    );

    expect(codes(result).sort()).toEqual(["page/invalid-encoding", "page/too-large"]);
  });

  it("reports an unreadable page once, without follow-up anchor errors", async () => {
    const result = await validateRelease(
      memory({
        ...minimal,
        "docs/public/index.md": "# Start\n\n[setup](guide.md#setup)\n",
        "docs/public/guide.md": Uint8Array.of(0x23, 0x20, 0xc3, 0x28),
      }),
      { repository: "knotum/gadgets" },
    );

    expect(codes(result)).toEqual(["page/invalid-encoding"]);
  });

  it("still checks anchors on pages that fail for other reasons", async () => {
    const result = await validateRelease(
      memory({
        ...minimal,
        "docs/public/guide.md": "Intro.\n\n# Guide\n\n## Setup\n",
      }),
      { repository: "knotum/gadgets" },
    );

    expect(codes(result)).toEqual(["page/title-not-first"]);
  });

  it("rejects a definition that nothing references", async () => {
    const png = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    const result = await validateRelease(
      memory({
        ...minimal,
        "docs/public/assets/logo.png": png,
        "docs/public/index.md": "# Start\n\n[logo]: assets/logo.png\n",
      }),
      { repository: "knotum/gadgets" },
    );

    expect(result.ok).toBe(false);
    expect(codes(result)).toEqual(["link/unused-definition"]);
  });

  it("validates fragments into repository Markdown files", async () => {
    const result = await validateRelease(
      memory({
        ...minimal,
        "README.md": "# Readme\n\n## Install\n",
        "docs/public/index.md": "# Start\n\n[ok](../../README.md#install) [bad](../../README.md#usage)\n",
      }),
      { repository: "knotum/gadgets" },
    );

    expect(result.diagnostics.map((d) => [d.code, d.column])).toEqual([
      ["link/unresolved-anchor", 31],
    ]);
  });
});
