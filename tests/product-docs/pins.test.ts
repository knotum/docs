import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { compareVersions, isVersion, parsePins, type PinsResult } from "@/lib/product-docs/pins";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";

function pins(products: unknown): PinsResult {
  return parsePins(JSON.stringify({ products }));
}

function codes(result: PinsResult): string[] {
  return result.ok ? [] : result.diagnostics.map((d) => d.code);
}

describe("parsePins", () => {
  it("reads a pin with and without a version", () => {
    const result = pins([
      { repository: "knotum/sheetsmith", commit: COMMIT, version: "0.1.0" },
      { repository: "knotum/gadgets", commit: COMMIT },
    ]);

    expect(result).toEqual({
      ok: true,
      pins: [
        { repository: "knotum/sheetsmith", product: "sheetsmith", commit: COMMIT, version: "0.1.0" },
        { repository: "knotum/gadgets", product: "gadgets", commit: COMMIT },
      ],
    });
  });

  it("accepts a file without products", () => {
    expect(pins([])).toEqual({ ok: true, pins: [] });
  });

  it("accepts the pin file of this repository", async () => {
    const text = await readFile(new URL("../../product-docs.json", import.meta.url), "utf8");

    expect(parsePins(text).ok).toBe(true);
  });

  it.each([
    ["main", "a branch name"],
    ["v0.1.0", "a tag name"],
    ["0123456", "a short SHA"],
    [COMMIT.toUpperCase(), "an uppercase SHA"],
    [`${COMMIT}0`, "a SHA of the wrong length"],
    [undefined, "no commit"],
    [42, "a number"],
  ])("rejects the commit %j, %s", (commit, _description) => {
    const result = pins([{ repository: "knotum/sheetsmith", commit }]);

    expect(codes(result)).toEqual(["pins/invalid-commit"]);
    expect(result.ok ? "" : result.diagnostics[0]?.message).toContain("Never pin a branch or a tag name");
  });

  it.each(["sheetsmith", "knotum/Sheetsmith", "knotum/og", "knotum/health", "https://github.com/knotum/sheetsmith", 7])(
    "rejects the repository %j",
    (repository) => {
      expect(codes(pins([{ repository, commit: COMMIT }]))).toEqual(["pins/invalid-repository"]);
    },
  );

  it.each(["v0.1.0", "0.1", "1.0.0.0", "01.0.0", "latest", "", 1])("rejects the version %j", (version) => {
    expect(codes(pins([{ repository: "knotum/sheetsmith", commit: COMMIT, version }]))).toEqual([
      "pins/invalid-version",
    ]);
  });

  it("rejects two products with the same URL prefix", () => {
    const result = pins([
      { repository: "knotum/sheetsmith", commit: COMMIT },
      { repository: "another/sheetsmith", commit: COMMIT },
    ]);

    expect(codes(result)).toEqual(["pins/duplicate-product"]);
  });

  it("rejects unknown keys at both levels", () => {
    const result = parsePins(
      JSON.stringify({
        products: [{ repository: "knotum/sheetsmith", commit: COMMIT, branch: "main" }],
        defaults: {},
      }),
    );

    expect(codes(result)).toEqual(["pins/unknown-key", "pins/unknown-key"]);
  });

  it.each(["", "{", "[]", "null", '{"products": {}}', '{"products": [1]}'])("rejects the file content %j", (text) => {
    const result = parsePins(text);

    expect(result.ok).toBe(false);
    expect(codes(result)[0]).toMatch(/^pins\/invalid-(json|type)$/);
  });

  it("names the position of a syntax error", () => {
    const result = parsePins('{\n  "products": [\n    {"repository": "knotum/gadgets",}\n  ]\n}\n');

    expect(result.ok ? [] : result.diagnostics).toEqual([
      expect.objectContaining({ code: "pins/invalid-json", line: 3, column: 37 }),
    ]);
  });

  it("reports every problem with the file name", () => {
    const result = pins([{ repository: "knotum", commit: "main", version: "v1" }]);

    expect(codes(result)).toEqual(["pins/invalid-repository", "pins/invalid-commit", "pins/invalid-version"]);
    expect(result.ok ? [] : result.diagnostics.map((d) => d.file)).toEqual(Array(3).fill("product-docs.json"));
  });
});

describe("versions", () => {
  it.each(["0.1.0", "1.0.0", "10.20.30", "1.0.0-rc.1", "1.0.0-alpha"])("accepts %s", (version) => {
    expect(isVersion(version)).toBe(true);
  });

  it.each([
    ["0.1.0", "0.2.0"],
    ["0.9.0", "0.10.0"],
    ["0.1.9", "0.2.0"],
    ["1.9.9", "2.0.0"],
    ["1.0.0-rc.1", "1.0.0"],
    ["1.0.0-alpha", "1.0.0-beta"],
    ["1.0.0-rc.1", "1.0.0-rc.2"],
    ["1.0.0-rc.2", "1.0.0-rc.10"],
    ["1.0.0-rc", "1.0.0-rc.1"],
    ["1.0.0-1", "1.0.0-alpha"],
  ])("orders %s before %s", (older, newer) => {
    expect(compareVersions(older, newer)).toBeLessThan(0);
    expect(compareVersions(newer, older)).toBeGreaterThan(0);
  });

  it.each(["1.0.0-01", "1.0.0-rc.01", "1.0.0+build", "1.0.0-a..b", "1.0.0-", "01.0.0", "v1.0.0"])(
    "rejects %s",
    (version) => {
      expect(isVersion(version)).toBe(false);
    },
  );

  it("orders numbers that are too long for exact arithmetic", () => {
    expect(compareVersions("1.0.0-9007199254740992", "1.0.0-9007199254740993")).toBeLessThan(0);
    expect(compareVersions(`${"9".repeat(400)}.0.0`, `1${"0".repeat(400)}.0.0`)).toBeLessThan(0);
    expect(compareVersions(`1${"0".repeat(400)}.0.0`, `1${"0".repeat(400)}.0.0`)).toBe(0);
  });

  it("treats equal versions as equal and rejects other text", () => {
    expect(compareVersions("1.2.3", "1.2.3")).toBe(0);
    expect(compareVersions("1.0.0-rc.1", "1.0.0-rc.1")).toBe(0);
    expect(() => compareVersions("1.2", "1.2.3")).toThrow();
  });
});
