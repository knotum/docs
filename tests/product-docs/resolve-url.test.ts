import { resolveUrl } from "@/lib/product-docs/resolve-url";
import { it, expect, describe } from "vitest";

describe("resolve-url", () => {
  it.each([
    ["sheetsmith", "index.md", "/sheetsmith"],
    ["sheetsmith", "commands.md", "/sheetsmith/commands"],
    ["sheetsmith", "guides/index.md", "/sheetsmith/guides"],
    ["api", "guides/printing/copies.md", "/api/guides/printing/copies"],
    ["api", "authentication.md", "/api/authentication"],
  ])("resolves %s/%s to %s", (repositoryName, filePath, urlPath) => {
    const url = resolveUrl(repositoryName, filePath);
    expect(url).toBe(urlPath);
  });
});
