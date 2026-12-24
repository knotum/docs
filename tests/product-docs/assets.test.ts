import { describe, expect, it } from "vitest";
import {
  DEFAULT_ASSET_POLICY,
  validateAssets,
  type AssetPolicy,
  type AssetReference,
} from "@/lib/product-docs/assets";
import type { LinkUse } from "@/lib/product-docs/markdown";
import { FileIndex, MemorySnapshot } from "@/lib/product-docs/snapshot";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const PAGE = "docs/public/index.md";

const bytes = {
  png: Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13),
  jpeg: Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46),
  webp: new TextEncoder().encode("RIFF\u0024\u0000\u0000\u0000WEBPVP8 "),
  pdf: new TextEncoder().encode("%PDF-1.7\n%âãÏÓ\n"),
};

function snapshot(
  files: Record<string, string | Uint8Array>,
  special: Record<string, "symlink" | "submodule"> = {},
) {
  const prefix = (path: string) => `docs/public/assets/${path}`;
  return new MemorySnapshot({
    commit: COMMIT,
    files: Object.fromEntries(Object.entries(files).map(([p, c]) => [prefix(p), c])),
    special: Object.fromEntries(Object.entries(special).map(([p, k]) => [prefix(p), k])),
  });
}

function ref(path: string, uses: LinkUse[] = ["link"], line = 1): AssetReference {
  return { sourcePath: `docs/public/assets/${path}`, uses, file: PAGE, line, column: 1 };
}

async function check(
  files: Record<string, string | Uint8Array>,
  references: AssetReference[],
  options: { policy?: AssetPolicy; special?: Record<string, "symlink" | "submodule"> } = {},
) {
  const repo = snapshot(files, options.special);
  const result = await validateAssets(
    references,
    "sheetsmith",
    repo,
    await repo.listFiles(),
    options.policy,
  );
  return {
    ...result,
    codes: result.diagnostics.map((d) => d.code),
    messages: result.diagnostics.map((d) => d.message).join("\n"),
  };
}

describe("validateAssets", () => {
  it.each([
    ["plot.png", bytes.png, "image/png"],
    ["photo.jpg", bytes.jpeg, "image/jpeg"],
    ["photo.jpeg", bytes.jpeg, "image/jpeg"],
    ["chart.webp", bytes.webp, "image/webp"],
  ])("embeds and links the image %s", async (name, content, mediaType) => {
    const result = await check({ [name]: content }, [ref(name, ["image"]), ref(name, ["link"])]);

    expect(result.diagnostics).toEqual([]);
    expect(result.assets).toEqual([
      {
        sourcePath: `docs/public/assets/${name}`,
        publicPath: `assets/${name}`,
        url: `/sheetsmith/assets/${name}`,
        mediaType,
        content,
      },
    ]);
  });

  it.each([
    ["manual.pdf", bytes.pdf, "application/pdf"],
    ["sheet.yaml", "title: Sheet\nitems: []\n", "application/yaml"],
    ["sheet.yml", "title: Sheet\n", "application/yaml"],
    ["schema.json", '{ "type": "object" }', "application/json"],
    ["scores.csv", "name,score\nAda,3\n", "text/csv"],
    ["notes.txt", "Tabs\tand\r\nnewlines are fine.\n", "text/plain"],
  ])("publishes the download %s", async (name, content, mediaType) => {
    const result = await check({ [name]: content }, [ref(name)]);

    expect(result.diagnostics).toEqual([]);
    expect(result.assets[0]).toMatchObject({ url: `/sheetsmith/assets/${name}`, mediaType });
  });

  it("publishes each referenced asset once, in path order, including subfolders", async () => {
    const result = await check(
      { "z.png": bytes.png, "figures/a.png": bytes.png },
      [ref("z.png", ["image"]), ref("figures/a.png", ["image"]), ref("z.png", ["link"], 9)],
    );

    expect(result.assets.map((asset) => asset.url)).toEqual([
      "/sheetsmith/assets/figures/a.png",
      "/sheetsmith/assets/z.png",
    ]);
  });

  it("ignores and never reads unreferenced files", async () => {
    const repo = snapshot({
      "used.png": bytes.png,
      "unused.svg": "<svg/>",
      "unused.exe": "MZ",
    });
    const read: string[] = [];
    const spy = {
      readFile: (path: string) => {
        read.push(path);
        return repo.readFile(path);
      },
    };

    const result = await validateAssets(
      [ref("used.png", ["image"])],
      "sheetsmith",
      spy,
      await repo.listFiles(),
    );

    expect(result.diagnostics).toEqual([]);
    expect(result.assets.map((asset) => asset.publicPath)).toEqual(["assets/used.png"]);
    expect(read).toEqual(["docs/public/assets/used.png"]);
  });

  it.each([
    ["figure.svg", ["image"], "until the importer can sanitize them"],
    ["figure.svg", ["link"], "until the importer can sanitize them"],
    ["bundle.zip", ["link"], "ZIP archives are outside the pilot"],
    ["animation.gif", ["image"], "unsupported format"],
    ["tool.exe", ["link"], "unsupported format"],
    ["notes.md", ["link"], "unsupported format"],
    ["readme", ["link"], "unsupported format"],
    ["v1.2/readme", ["link"], "unsupported format"],
  ] as const)("rejects %s used as %j", async (name, uses, reason) => {
    const result = await check({ [name]: "content" }, [ref(name, [...uses])]);

    expect(result.codes).toEqual(["asset/unsupported-format"]);
    expect(result.messages).toContain(reason);
    expect(result.assets).toEqual([]);
  });

  it.each(["manual.pdf", "sheet.yaml", "schema.json", "notes.txt"])(
    "rejects embedding the download %s as an image",
    async (name) => {
      const content = name.endsWith(".pdf") ? bytes.pdf : name.endsWith(".json") ? "{}" : "text";
      const result = await check({ [name]: content }, [ref(name, ["image"], 4), ref(name, ["image"], 8)]);

      expect(result.codes).toEqual(["asset/invalid-use", "asset/invalid-use"]);
      expect(result.diagnostics.map((d) => d.line)).toEqual([4, 8]);
    },
  );

  it.each([
    ["plot.png", bytes.jpeg, "PNG signature"],
    ["photo.jpg", bytes.png, "JPEG signature"],
    ["chart.webp", bytes.png, "WebP signature"],
    ["empty.png", new Uint8Array(), "PNG signature"],
    ["manual.pdf", "<html>", "%PDF-"],
    ["notes.txt", Uint8Array.of(0x48, 0xc3, 0x28), "not valid UTF-8"],
    ["notes.txt", "null\u0000byte", "control characters"],
    ["sheet.yaml", bytes.png, "not valid UTF-8"],
    ["schema.json", "{ broken", "cannot be parsed"],
  ])("rejects %s when its content does not match", async (name, content, reason) => {
    const result = await check({ [name]: content }, [ref(name)]);

    expect(result.codes).toEqual(["asset/invalid-content"]);
    expect(result.messages).toContain(reason);
  });

  it("enforces the default image size limit", async () => {
    const large = new Uint8Array(2 * 1024 * 1024 + 1);
    large.set(bytes.png);
    const result = await check({ "large.png": large }, [ref("large.png", ["image"])]);

    expect(result.codes).toEqual(["asset/too-large"]);
    expect(result.messages).toContain(
      "is 2.0 MiB (2097153 bytes), above the 2.0 MiB (2097152 bytes) limit for image/png",
    );
  });

  it("enforces per-format and per-release limits from the policy", async () => {
    const policy: AssetPolicy = {
      ...DEFAULT_ASSET_POLICY,
      formats: {
        ...DEFAULT_ASSET_POLICY.formats,
        txt: { ...DEFAULT_ASSET_POLICY.formats.txt!, maxBytes: 4 },
      },
      maxTotalBytes: 20,
    };

    const perFormat = await check({ "a.txt": "12345" }, [ref("a.txt")], { policy });
    expect(perFormat.codes).toEqual(["asset/too-large"]);

    const total = await check(
      { "a.png": bytes.png, "b.png": bytes.png },
      [ref("a.png", ["image"]), ref("b.png", ["image"])],
      { policy },
    );
    expect(total.codes).toEqual(["asset/total-too-large"]);
    expect(total.assets).toEqual([]);
  });

  it.each(["Plot.png", "my plot.png", "-plot.png"])("rejects the file name %j", async (name) => {
    const result = await check({ [name]: bytes.png }, [ref(name, ["image"])]);

    expect(result.codes).toEqual(["asset/invalid-name"]);
  });

  it("rejects symbolic links", async () => {
    const result = await check({}, [ref("link.png", ["image"])], { special: { "link.png": "symlink" } });

    expect(result.codes).toEqual(["asset/not-regular-file"]);
  });

  it("reports a missing file defensively", async () => {
    const result = await check({}, [ref("gone.png", ["image"])]);

    expect(result.codes).toEqual(["asset/missing"]);
  });

  it("reports the page and position of the reference", async () => {
    const result = await check({ "figure.svg": "<svg/>" }, [ref("figure.svg", ["image"], 12)]);

    expect(result.diagnostics[0]).toMatchObject({
      severity: "error",
      file: PAGE,
      line: 12,
      column: 1,
    });
    expect(result.diagnostics[0]?.message).toMatch(/^docs\/public\/assets\/figure\.svg /);
  });
});

describe("validateAssets after review", () => {
  it("accepts a file at the limit and rejects one byte more", async () => {
    const policy: AssetPolicy = {
      ...DEFAULT_ASSET_POLICY,
      formats: { txt: { ...DEFAULT_ASSET_POLICY.formats.txt!, maxBytes: 4 } },
      maxTotalBytes: 8,
    };

    const atLimit = await check({ "a.txt": "1234", "b.txt": "1234" }, [ref("a.txt"), ref("b.txt")], {
      policy,
    });
    expect(atLimit.codes).toEqual([]);
    expect(atLimit.assets).toHaveLength(2);

    const above = await check(
      { "a.txt": "1234", "b.txt": "1234", "c.txt": "1" },
      [ref("a.txt"), ref("b.txt"), ref("c.txt")],
      { policy },
    );
    expect(above.codes).toEqual(["asset/total-too-large"]);
  });

  it("stops reading once the listed sizes exceed the total", async () => {
    const policy: AssetPolicy = { ...DEFAULT_ASSET_POLICY, maxTotalBytes: 20 };
    const repo = snapshot({ "a.png": bytes.png, "b.png": bytes.png, "c.png": bytes.png });
    const read: string[] = [];

    const result = await validateAssets(
      [ref("a.png"), ref("b.png"), ref("c.png")],
      "sheetsmith",
      {
        readFile: (path) => {
          read.push(path);
          return repo.readFile(path);
        },
      },
      await repo.listFiles(),
      policy,
    );

    expect(read).toEqual(["docs/public/assets/a.png"]);
    expect(result.diagnostics.map((d) => d.code)).toEqual(["asset/total-too-large"]);
    expect(result.diagnostics[0]?.message).toContain("total 36 bytes");
  });

  it("counts a file once however often it is referenced", async () => {
    const policy: AssetPolicy = { ...DEFAULT_ASSET_POLICY, maxTotalBytes: 12 };
    const result = await check(
      { "a.png": bytes.png },
      [ref("a.png", ["image"], 1), ref("a.png", ["link"], 2), ref("a.png", ["image"], 3)],
      { policy },
    );

    expect(result.codes).toEqual([]);
    expect(result.assets).toHaveLength(1);
  });

  it("checks the bytes it read when the listed size is too small", async () => {
    const repo = snapshot({ "big.txt": "x".repeat(2 * 1024 * 1024) });
    const stale = new FileIndex([
      { path: "docs/public/assets/big.txt", kind: "file", size: 10 },
    ]);

    const result = await validateAssets([ref("big.txt")], "sheetsmith", repo, stale);

    expect(result.diagnostics.map((d) => d.code)).toEqual(["asset/too-large"]);
  });

  it("reports a file that cannot be read", async () => {
    const repo = snapshot({ "a.png": bytes.png });

    const result = await validateAssets(
      [ref("a.png")],
      "sheetsmith",
      { readFile: () => Promise.reject(new Error("object missing")) },
      await repo.listFiles(),
    );

    expect(result.diagnostics.map((d) => d.code)).toEqual(["asset/unreadable"]);
  });

  it("treats an extension that names an object property as unsupported", async () => {
    const result = await check({ "figure.constructor": "x" }, [ref("figure.constructor")]);

    expect(result.codes).toEqual(["asset/unsupported-format"]);
    expect(result.messages).toContain("has an unsupported format");
  });

  it("rejects other RIFF files named .webp", async () => {
    const wave = new TextEncoder().encode("RIFF\u0024\u0000\u0000\u0000WAVEfmt ");
    const result = await check({ "sound.webp": wave }, [ref("sound.webp", ["image"])]);

    expect(result.codes).toEqual(["asset/invalid-content"]);
  });

  it("rejects a submodule", async () => {
    const result = await check({}, [ref("vendor.png", ["image"])], {
      special: { "vendor.png": "submodule" },
    });

    expect(result.codes).toEqual(["asset/not-regular-file"]);
  });

  it("reports a broken file at every reference", async () => {
    const result = await check({ "plot.png": "not a png" }, [
      ref("plot.png", ["image"], 4),
      ref("plot.png", ["link"], 9),
    ]);

    expect(result.diagnostics.map((d) => [d.code, d.line])).toEqual([
      ["asset/invalid-content", 4],
      ["asset/invalid-content", 9],
    ]);
  });

  it("reports a wrong use together with wrong content", async () => {
    const result = await check({ "manual.pdf": "not a pdf" }, [
      ref("manual.pdf", ["image"], 2),
      ref("manual.pdf", ["link"], 5),
    ]);

    expect(result.diagnostics.map((d) => [d.code, d.line])).toEqual([
      ["asset/invalid-use", 2],
      ["asset/invalid-content", 2],
      ["asset/invalid-content", 5],
    ]);
  });

  it("reports every problem of a mixed release with its position", async () => {
    const result = await check(
      { "ok.png": bytes.png, "bad.png": "x", "figure.svg": "<svg/>", "Big Name.png": bytes.png },
      [
        ref("ok.png", ["image"], 1),
        ref("bad.png", ["image"], 2),
        ref("figure.svg", ["image"], 3),
        ref("Big Name.png", ["image"], 4),
        ref("gone.pdf", ["link"], 5),
      ],
    );

    expect(result.diagnostics.map((d) => [d.code, d.line])).toEqual([
      ["asset/invalid-name", 4],
      ["asset/invalid-content", 2],
      ["asset/unsupported-format", 3],
      ["asset/missing", 5],
    ]);
    expect(result.assets).toEqual([]);
  });

  it("explains the name rule", async () => {
    const result = await check({ "-plot.png": bytes.png }, [ref("-plot.png", ["image"])]);

    expect(result.messages).toContain("start and end with a letter or digit");
  });
});
