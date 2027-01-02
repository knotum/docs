import { describe, expect, it } from "vitest";
import { parseManifest, type ManifestResult } from "@/lib/product-docs/manifest";

function codes(result: ManifestResult): string[] {
  return result.ok ? [] : result.diagnostics.map((d) => d.code);
}

function messages(result: ManifestResult): string {
  return result.ok ? "" : result.diagnostics.map((d) => d.message).join("\n");
}

const specExample = {
  title: "Sheetsmith",
  description: "Create printable worksheets from YAML.",
  pages: [
    { page: "index.md", title: "Getting started" },
    {
      group: "Authoring",
      pages: ["authoring.md", "text-math.md", "figures.md"],
    },
    { group: "Reference", pages: ["commands.md"] },
  ],
};

describe("parseManifest", () => {
  it.each([
    [null, "manifest/invalid-type"],
    [{}, "manifest/missing-key"],
    [{ description: "Blätter", pages: [] }, "manifest/unknown-key"],
    [{ description: "Blätter", labels: [] }, "manifest/invalid-type"],
    [{ description: "Blätter", labels: { Start: "A\nB" } }, "manifest/invalid-text"],
    [{ description: "Blätter", labels: { "A\nB": "Start" } }, "manifest/invalid-text"],
  ] as const)("validates German navigation metadata %j", (de, code) => {
    const result = parseManifest(JSON.stringify({ ...specExample, de }));
    expect(codes(result)).toEqual([code]);
    expect(messages(result)).toContain("manifest.de");
  });

  it("accepts the specification example", () => {
    const result = parseManifest(JSON.stringify(specExample));

    expect(result).toEqual({
      ok: true,
      manifest: {
        title: "Sheetsmith",
        description: "Create printable worksheets from YAML.",
        entries: [
          {
            kind: "page",
            file: "index.md",
            label: "Getting started",
            location: "pages[0]",
          },
          {
            kind: "group",
            label: "Authoring",
            location: "pages[1]",
            pages: [
              { kind: "page", file: "authoring.md", location: "pages[1].pages[0]" },
              { kind: "page", file: "text-math.md", location: "pages[1].pages[1]" },
              { kind: "page", file: "figures.md", location: "pages[1].pages[2]" },
            ],
          },
          {
            kind: "group",
            label: "Reference",
            location: "pages[2]",
            pages: [
              { kind: "page", file: "commands.md", location: "pages[2].pages[0]" },
            ],
          },
        ],
      },
    });
  });

  it("accepts nested folders that contain pages, groups and folders", () => {
    const result = parseManifest(
      JSON.stringify({
        title: "Sheetsmith",
        description: "Worksheets.",
        pages: [
          "index.md",
          {
            folder: "guides",
            title: "Guides",
            pages: [
              "index.md",
              { group: "Basics", pages: ["start.md"] },
              { folder: "printing", title: "Printing", pages: ["copies.md"] },
            ],
          },
        ],
      }),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const folder = result.manifest.entries[1];
    expect(folder).toMatchObject({ kind: "folder", folder: "guides", label: "Guides" });
    expect(folder?.kind === "folder" && folder.entries.map((e) => e.kind)).toEqual([
      "page",
      "group",
      "folder",
    ]);
  });

  it("trims labels and keeps array order", () => {
    const result = parseManifest(
      JSON.stringify({
        title: "  Product  ",
        description: "Text.",
        pages: ["b.md", "index.md", "a.md"],
      }),
    );

    expect(result.ok && result.manifest.title).toBe("Product");
    expect(
      result.ok && result.manifest.entries.map((e) => e.kind === "page" && e.file),
    ).toEqual(["b.md", "index.md", "a.md"]);
  });

  it("rejects invalid JSON with a reason", () => {
    const result = parseManifest("{ \"title\": ");

    expect(codes(result)).toEqual(["manifest/invalid-json"]);
    expect(result.ok || result.diagnostics[0]?.file).toBe("docs/public/manifest.json");
  });

  it.each([
    ["an array", "[]"],
    ["a string", "\"index.md\""],
    ["null", "null"],
  ])("rejects %s at the top level", (_name, text) => {
    expect(codes(parseManifest(text))).toEqual(["manifest/invalid-type"]);
  });

  it("requires a title, a description and pages", () => {
    const result = parseManifest("{}");

    expect(codes(result)).toEqual([
      "manifest/missing-key",
      "manifest/missing-key",
      "manifest/invalid-type",
    ]);
  });

  it("rejects empty labels and unknown keys", () => {
    const result = parseManifest(
      JSON.stringify({
        title: " ",
        description: "Text.",
        pages: [{ page: "index.md", title: "", label: "Start" }],
        version: 2,
      }),
    );

    expect(codes(result).sort()).toEqual([
      "manifest/invalid-type",
      "manifest/invalid-type",
      "manifest/unknown-key",
      "manifest/unknown-key",
    ]);
    expect(messages(result)).toContain('manifest has unknown key "version"');
    expect(messages(result)).toContain('pages[0] has unknown key "label"');
  });

  it("rejects empty page arrays at every level", () => {
    const result = parseManifest(
      JSON.stringify({
        title: "T",
        description: "D",
        pages: [
          "index.md",
          { group: "Empty", pages: [] },
          { folder: "guides", title: "Guides", pages: [] },
        ],
      }),
    );

    expect(codes(result)).toEqual(["manifest/empty-pages", "manifest/empty-pages"]);
  });

  it("rejects groups that contain groups or folders", () => {
    const result = parseManifest(
      JSON.stringify({
        title: "T",
        description: "D",
        pages: [
          {
            group: "Outer",
            pages: [
              { group: "Inner", pages: ["a.md"] },
              { folder: "guides", title: "Guides", pages: ["b.md"] },
            ],
          },
        ],
      }),
    );

    expect(codes(result)).toEqual(["manifest/invalid-group", "manifest/invalid-group"]);
  });

  it("rejects entries with zero or several kinds", () => {
    const result = parseManifest(
      JSON.stringify({
        title: "T",
        description: "D",
        pages: [{ title: "Nothing" }, { page: "a.md", group: "G", pages: [] }, 42],
      }),
    );

    expect(codes(result)).toEqual([
      "manifest/invalid-entry",
      "manifest/invalid-entry",
      "manifest/invalid-type",
    ]);
  });

  it.each([
    ["../README.md", "manifest/outside-public-directory"],
    ["/etc/passwd.md", "manifest/outside-public-directory"],
    ["./index.md", "manifest/outside-public-directory"],
    ["guides/copies.md", "manifest/invalid-page"],
    ["guides\\copies.md", "manifest/invalid-page"],
    ["notes.txt", "manifest/invalid-page"],
    ["index.MD", "manifest/invalid-page"],
    ["Getting Started.md", "manifest/invalid-name"],
    ["-draft.md", "manifest/invalid-name"],
    [".md", "manifest/invalid-name"],
  ])("rejects the page path %s", (file, code) => {
    const result = parseManifest(
      JSON.stringify({ title: "T", description: "D", pages: [file] }),
    );

    expect(codes(result)).toEqual([code]);
  });

  it.each([
    ["..", "manifest/outside-public-directory"],
    ["guides/printing", "manifest/invalid-name"],
    ["Guides", "manifest/invalid-name"],
  ])("rejects the folder name %s", (folder, code) => {
    const result = parseManifest(
      JSON.stringify({
        title: "T",
        description: "D",
        pages: [{ folder, title: "F", pages: ["a.md"] }],
      }),
    );

    expect(codes(result)).toEqual([code]);
  });

  it("requires a title for folders", () => {
    const result = parseManifest(
      JSON.stringify({
        title: "T",
        description: "D",
        pages: [{ folder: "guides", pages: ["a.md"] }],
      }),
    );

    expect(codes(result)).toEqual(["manifest/missing-key"]);
  });

  it("reports every problem in one pass with its JSON location", () => {
    const result = parseManifest(
      JSON.stringify({
        title: "T",
        description: "D",
        pages: [
          "index.md",
          { folder: "guides", title: "Guides", pages: ["../x.md", { page: 3 }] },
        ],
      }),
    );

    expect(messages(result)).toContain('pages[1].pages[0] "../x.md"');
    expect(messages(result)).toContain("pages[1].pages[1].page must be a file name");
  });
});

describe("parseManifest with untrusted text", () => {
  const withTitle = (title: string) =>
    parseManifest(JSON.stringify({ title, description: "D", pages: ["index.md"] }));

  it.each([
    ["a line break", "Sheetsmith\n\n# Injected"],
    ["a control character", "Bell\u0007"],
    ["a bidirectional override", "abc\u202Edef"],
    ["a line separator", "one\u2028two"],
    ["a lone surrogate", "\ud800"],
  ])("rejects a label with %s", (_name, title) => {
    expect(codes(withTitle(title))).toEqual(["manifest/invalid-text"]);
  });

  it("rejects a label that renders nothing", () => {
    expect(codes(withTitle("\u200b"))).toEqual(["manifest/invalid-type"]);
  });

  it("rejects unknown keys in group and folder entries", () => {
    const result = parseManifest(
      JSON.stringify({
        title: "T",
        description: "D",
        pages: [
          "index.md",
          { group: "G", pages: ["a.md"], icon: "x" },
          { folder: "f", title: "F", pages: ["b.md"], open: true },
        ],
      }),
    );

    expect(codes(result)).toEqual(["manifest/unknown-key", "manifest/unknown-key"]);
  });

  it("keeps a quoted value on one line and shortens it", () => {
    const result = parseManifest(
      JSON.stringify({
        title: "T",
        description: "D",
        pages: ["x\n::error::injected.md", `${"a".repeat(500)}.txt`],
      }),
    );

    expect(messages(result).split("\n")).toHaveLength(2);
    expect(messages(result)).toContain('"x\\n::error::injected.md"');
    expect(messages(result).length).toBeLessThan(500);
  });

  it.each([
    ["-draft.md", "start and end with a letter or digit"],
    ["a//b.md", "must name a file in the current folder"],
    ["", "must name a file in the current folder"],
  ])("explains what is wrong with the page %j", (page, text) => {
    const result = parseManifest(
      JSON.stringify({ title: "T", description: "D", pages: [page] }),
    );

    expect(messages(result)).toContain(text);
  });

  it("explains a folder name with a trailing slash", () => {
    const result = parseManifest(
      JSON.stringify({
        title: "T",
        description: "D",
        pages: [{ folder: "guides/", title: "Guides", pages: ["a.md"] }],
      }),
    );

    expect(messages(result)).toContain("must name one subfolder");
  });

  it("reports the position of a JSON syntax error when Node names it", () => {
    const result = parseManifest('{\n  "title": "T",\n}');

    expect(codes(result)).toEqual(["manifest/invalid-json"]);
    expect(result.ok ? undefined : result.diagnostics[0]).toMatchObject({
      line: 3,
      column: 1,
    });
  });

  it("limits how deep folders nest", () => {
    let entry: unknown = "a.md";
    for (let level = 0; level < 5000; level++) {
      entry = { folder: "f", title: "F", pages: [entry] };
    }

    const result = parseManifest(
      JSON.stringify({ title: "T", description: "D", pages: [entry] }),
    );

    expect(codes(result)).toEqual(["manifest/too-deep"]);
  });
});
