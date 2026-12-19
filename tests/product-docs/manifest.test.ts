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
