import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { importTextReport, main } from "@/lib/product-docs/cli";
import { fetchPinnedCommit, FetchError } from "@/lib/product-docs/fetch";
import { importProducts } from "@/lib/product-docs/import";
import { fixtureRepository, git } from "./fixture";

let gadgets: { directory: string; head: string };
let broken: { directory: string; head: string };
const scratch: string[] = [];

/** A site root with a pin file and an empty fetch cache. */
async function site(products: unknown[]): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "product-docs-site-"));
  scratch.push(root);
  await writeFile(join(root, "product-docs.json"), JSON.stringify({ products }));
  return root;
}

beforeAll(async () => {
  gadgets = await fixtureRepository("gadgets");
  broken = await fixtureRepository("broken");
});

afterAll(async () => {
  for (const directory of [gadgets.directory, broken.directory, ...scratch]) {
    await rm(directory, { recursive: true, force: true });
  }
});

describe("fetchPinnedCommit", () => {
  it("fetches the pinned commit and reads it from the cache afterwards", async () => {
    const cacheDirectory = await site([]);
    const copy = await fixtureRepository("gadgets");
    const pin = { repository: "knotum/gadgets", product: "gadgets", commit: copy.head };

    const first = await fetchPinnedCommit(pin, { cacheDirectory, source: copy.directory });
    expect(first.commit).toBe(copy.head);
    expect((await first.listFiles()).get("docs/public/manifest.json")?.kind).toBe("file");

    // The source is gone, so a second fetch would fail.
    await rm(copy.directory, { recursive: true, force: true });
    const second = await fetchPinnedCommit(pin, { cacheDirectory, source: copy.directory });
    expect(new TextDecoder().decode(await second.readFile("docs/public/index.md"))).toContain("# ");
  });

  it("fetches a commit that no branch of the source points at any more", async () => {
    const copy = await fixtureRepository("gadgets");
    scratch.push(copy.directory);
    await writeFile(join(copy.directory, "docs/public/index.md"), "# Changed\n");
    git(copy.directory, "commit", "--quiet", "--all", "--message=Change");
    const cacheDirectory = await site([]);

    const snapshot = await fetchPinnedCommit(
      { repository: "knotum/gadgets", product: "gadgets", commit: copy.head },
      { cacheDirectory, source: copy.directory },
    );

    expect(snapshot.commit).toBe(copy.head);
  });

  it.each([
    ["an unknown commit", "0123456789abcdef0123456789abcdef01234567"],
    ["a tree instead of a commit", "tree"],
  ])("fails for %s", async (_name, value) => {
    const commit = value === "tree" ? git(gadgets.directory, "rev-parse", "HEAD^{tree}") : value;

    await expect(
      fetchPinnedCommit(
        { repository: "knotum/gadgets", product: "gadgets", commit },
        { cacheDirectory: await site([]), source: gadgets.directory },
      ),
    ).rejects.toBeInstanceOf(FetchError);
  });

  it("fails for a source that does not exist and names it", async () => {
    await expect(
      fetchPinnedCommit(
        { repository: "knotum/gadgets", product: "gadgets", commit: gadgets.head },
        { cacheDirectory: await site([]), source: join(tmpdir(), "product-docs-no-such-repository") },
      ),
    ).rejects.toThrow(/Cannot fetch commit .* of knotum\/gadgets from .*no-such-repository/);
  });
});

describe("importProducts", () => {
  it("imports every pinned product", async () => {
    const root = await site([{ repository: "knotum/gadgets", commit: gadgets.head, version: "0.1.0" }]);

    const result = await importProducts({
      root,
      sources: new Map([["knotum/gadgets", gadgets.directory]]),
    });

    expect(result.ok).toBe(true);
    expect(result.ok && result.products.map(({ pin, release }) => [pin.version, release.commit, release.pages.length])).toEqual([
      ["0.1.0", gadgets.head, 5],
    ]);
    expect(importTextReport(result)).toContain(
      `Imported knotum/gadgets at ${gadgets.head.slice(0, 12)} (version 0.1.0): 5 pages and 3 assets under /gadgets.`,
    );
  });

  it("fails as a whole when one product is invalid and names file and position", async () => {
    const root = await site([
      { repository: "knotum/gadgets", commit: gadgets.head },
      { repository: "knotum/broken", commit: broken.head },
    ]);

    const result = await importProducts({
      root,
      sources: new Map([
        ["knotum/gadgets", gadgets.directory],
        ["knotum/broken", broken.directory],
      ]),
    });

    expect(result.ok).toBe(false);
    expect("products" in result).toBe(false);
    const report = importTextReport(result);
    expect(report).toContain(`knotum/broken at ${broken.head.slice(0, 12)}:`);
    expect(report).toMatch(/^ {2}docs\/public\/[\w.-]+:\d+:\d+ error /m);
    expect(report).toContain("Nothing is published.");
  });

  it("fails when a pinned commit cannot be fetched", async () => {
    const root = await site([
      { repository: "knotum/gadgets", commit: "0123456789abcdef0123456789abcdef01234567" },
    ]);

    const result = await importProducts({
      root,
      sources: new Map([["knotum/gadgets", gadgets.directory]]),
    });

    expect(result.findings.flatMap((f) => f.diagnostics.map((d) => [d.code, d.file]))).toEqual([
      ["import/fetch-failed", "product-docs.json"],
    ]);
  });

  it("fails for an invalid or missing pin file before fetching anything", async () => {
    const invalid = await importProducts({
      root: await site([{ repository: "knotum/gadgets", commit: "main" }]),
    });
    expect(invalid.findings[0]?.diagnostics.map((d) => d.code)).toEqual(["pins/invalid-commit"]);

    const missing = await importProducts({ root: await mkdtemp(join(tmpdir(), "product-docs-site-")).then((d) => (scratch.push(d), d)) });
    expect(missing.findings[0]?.diagnostics.map((d) => d.code)).toEqual(["pins/missing"]);
  });

  it("rejects a source for a product that is not pinned", async () => {
    const result = await importProducts({
      root: await site([]),
      sources: new Map([["knotum/gadgets", gadgets.directory]]),
    });

    expect(result.findings[0]?.diagnostics.map((d) => d.code)).toEqual(["pins/unknown-source"]);
  });
});

describe("product-docs import", () => {
  async function run(root: string, argv: string[], sources?: string) {
    let stdout = "";
    let stderr = "";
    const code = await main(["import", ...argv], {
      stdout: (text) => (stdout += text),
      stderr: (text) => (stderr += text),
      cwd: root,
      root,
      sources,
    });
    return { code, stdout, stderr };
  }

  it("exits with 0 for valid pins and takes sources from the option and the environment", async () => {
    const root = await site([{ repository: "knotum/gadgets", commit: gadgets.head }]);

    const byOption = await run(root, ["--source", `knotum/gadgets=${gadgets.directory}`]);
    expect(byOption).toMatchObject({ code: 0, stderr: "" });
    expect(byOption.stdout).toContain("Imported knotum/gadgets");

    const byEnvironment = await run(await site([{ repository: "knotum/gadgets", commit: gadgets.head }]), [], `knotum/gadgets=${gadgets.directory}`);
    expect(byEnvironment.code).toBe(0);
  });

  it("exits with 1 for invalid documentation and prints a JSON report on request", async () => {
    const root = await site([{ repository: "knotum/broken", commit: broken.head }]);
    const result = await run(root, ["--json", "--source", `knotum/broken=${broken.directory}`]);
    const report = JSON.parse(result.stdout);

    expect(result.code).toBe(1);
    expect(report).toMatchObject({ ok: false, products: [] });
    expect(report.findings[0]).toMatchObject({ repository: "knotum/broken", commit: broken.head });
    expect(report.findings[0].diagnostics.length).toBe(7);
  });

  it("exits with 2 for a source that is not a pair", async () => {
    const result = await run(await site([]), ["--source", "knotum/gadgets"]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("is not a source");
  });

  it("reports that no products are pinned", async () => {
    const result = await run(await site([]), []);

    expect(result).toMatchObject({ code: 0, stdout: "No products are pinned.\n" });
  });
});
