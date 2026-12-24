import { describe, expect, it } from "vitest";
import {
  error,
  formatDiagnostic,
  sortDiagnostics,
} from "@/lib/product-docs/diagnostics";
import { FileIndex, MemorySnapshot } from "@/lib/product-docs/snapshot";

describe("diagnostics", () => {
  it("formats a finding on one line", () => {
    const finding = error("link/missing-target", "a\n::error::b\u2028c", {
      file: "docs/public/index.md",
      line: 3,
      column: 9,
    });

    expect(formatDiagnostic(finding)).toBe(
      "docs/public/index.md:3:9 error link/missing-target a\\u000a::error::b\\u2028c",
    );
  });

  it("orders findings by file and position and keeps the reported order otherwise", () => {
    const manifest = Array.from({ length: 12 }, (_, index) =>
      error("manifest/invalid-page", `pages[${index}]`, { file: "manifest.json" }),
    );
    const sorted = sortDiagnostics([
      error("page/raw-html", "later", { file: "b.md", line: 4 }),
      ...manifest,
      error("page/raw-html", "earlier", { file: "b.md", line: 2 }),
    ]);

    expect(sorted.map((d) => d.message)).toEqual([
      "earlier",
      "later",
      ...manifest.map((d) => d.message),
    ]);
  });
});

describe("snapshot", () => {
  it("knows the directories that its files imply", () => {
    const index = new FileIndex([{ path: "docs/public/index.md", kind: "file", size: 1 }]);

    expect(index.isDirectory("docs")).toBe(true);
    expect(index.isDirectory("docs/public")).toBe(true);
    expect(index.isDirectory("docs/public/index.md")).toBe(false);
    expect(index.isDirectory("other")).toBe(false);
  });

  it("refuses a path that is both a file and a link", () => {
    expect(
      () =>
        new MemorySnapshot({
          commit: "0".repeat(40),
          files: { "a.md": "# A\n" },
          special: { "a.md": "symlink" },
        }),
    ).toThrow(/both a file and a symlink/);
  });
});
