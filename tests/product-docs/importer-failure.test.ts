import { describe, expect, it, vi } from "vitest";
import { validateRelease } from "@/lib/product-docs/importer";
import { MemorySnapshot } from "@/lib/product-docs/snapshot";
import { COMMIT } from "./fixture";

// Very deep nesting exhausts the parser's stack. The depth that does so
// depends on the runtime, so the failure is simulated here.
vi.mock("@/lib/product-docs/markdown", async (original) => {
  const actual = await original<typeof import("@/lib/product-docs/markdown")>();
  return {
    ...actual,
    analyzePage: (source: string, file: string) => {
      if (source.includes("TOO-DEEP")) {
        throw new RangeError("Maximum call stack size exceeded");
      }
      return actual.analyzePage(source, file);
    },
  };
});

describe("validateRelease with a page that cannot be parsed", () => {
  it("names the page and keeps the findings of other pages", async () => {
    const result = await validateRelease(
      new MemorySnapshot({
        commit: COMMIT,
        files: {
          "docs/public/manifest.json": JSON.stringify({
            title: "Gadgets",
            description: "Example.",
            pages: ["index.md", "guide.md"],
          }),
          "docs/public/index.md": "# Start\n\n[gone](missing.md) and [guide](guide.md#setup)\n",
          "docs/public/guide.md": "# Guide\n\nTOO-DEEP\n",
        },
      }),
      { repository: "knotum/gadgets" },
    );

    expect(result.diagnostics.map((d) => [d.code, d.file])).toEqual([
      ["page/unparsable", "docs/public/guide.md"],
      ["link/missing-target", "docs/public/index.md"],
    ]);
  });
});
