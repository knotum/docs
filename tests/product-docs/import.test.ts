import { execFile, execFileSync } from "node:child_process";
import { access, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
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

afterEach(() => {
  vi.unstubAllEnvs();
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

  const pinned = () => ({ repository: "knotum/gadgets", product: "gadgets", commit: gadgets.head });
  const exists = (path: string) => access(path).then(() => true, () => false);

  it("keeps commits from a source apart from commits from GitHub", async () => {
    const cacheDirectory = await site([]);
    await fetchPinnedCommit(pinned(), { cacheDirectory, source: gadgets.directory });

    // A later build without the source must fetch from GitHub again.
    expect(await exists(join(cacheDirectory, "source/knotum/gadgets.git/HEAD"))).toBe(true);
    expect(await exists(join(cacheDirectory, "github"))).toBe(false);
  });

  it("fetches again when an interrupted fetch left the commit without its files", async () => {
    const cacheDirectory = await site([]);
    const cache = join(cacheDirectory, "source/knotum/gadgets.git");
    await mkdir(cache, { recursive: true });
    git(cache, "init", "--bare", "--quiet");
    // Git unpacks a small fetch object by object, the commit first.
    const commit = execFileSync("git", ["-C", gadgets.directory, "cat-file", "commit", gadgets.head]);
    execFileSync("git", ["-C", cache, "hash-object", "-t", "commit", "-w", "--stdin"], { input: commit });
    expect(git(cache, "cat-file", "-t", gadgets.head)).toBe("commit");

    const snapshot = await fetchPinnedCommit(pinned(), { cacheDirectory, source: gadgets.directory });

    expect((await snapshot.listFiles()).get("docs/public/manifest.json")?.kind).toBe("file");
  });

  it.each([
    ["only a HEAD file", "ref: refs/heads/main\n"],
    ["an empty HEAD file", ""],
  ])("replaces a cache with %s and leaves the repository around it alone", async (_case, head) => {
    const root = await site([]);
    git(root, "init", "--quiet");
    const cache = join(root, ".cache/source/knotum/gadgets.git");
    await mkdir(cache, { recursive: true });
    await writeFile(join(cache, "HEAD"), head);

    const snapshot = await fetchPinnedCommit(pinned(), {
      cacheDirectory: join(root, ".cache"),
      source: gadgets.directory,
    });

    expect(snapshot.commit).toBe(gadgets.head);
    expect(await exists(join(root, ".git/shallow"))).toBe(false);
    expect(() => git(root, "cat-file", "-e", gadgets.head)).toThrow();
  });

  it("works when the user allows bare repositories only by explicit path", async () => {
    vi.stubEnv("GIT_CONFIG_COUNT", "1");
    vi.stubEnv("GIT_CONFIG_KEY_0", "safe.bareRepository");
    vi.stubEnv("GIT_CONFIG_VALUE_0", "explicit");

    const snapshot = await fetchPinnedCommit(pinned(), {
      cacheDirectory: await site([]),
      source: gadgets.directory,
    });

    expect((await snapshot.readFile("docs/public/index.md")).length).toBeGreaterThan(0);
  });

  it("rejects a pinned tag object, also on a second attempt", async () => {
    const copy = await fixtureRepository("gadgets");
    scratch.push(copy.directory);
    git(copy.directory, "tag", "--annotate", "--message=Release", "v0.1.0");
    const tag = git(copy.directory, "rev-parse", "refs/tags/v0.1.0");
    const cacheDirectory = await site([]);
    const fetchTag = () =>
      fetchPinnedCommit(
        { repository: "knotum/gadgets", product: "gadgets", commit: tag },
        { cacheDirectory, source: copy.directory },
      );

    await expect(fetchTag()).rejects.toThrow(`${tag} is not a commit in knotum/gadgets.`);
    await expect(fetchTag()).rejects.toThrow(`${tag} is not a commit in knotum/gadgets.`);
  });

  it("gives up on a source that accepts the connection and never answers", async () => {
    const sockets = new Set<Socket>();
    const server = createServer((socket) => sockets.add(socket));
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as { port: number };

    try {
      await expect(
        fetchPinnedCommit(pinned(), {
          cacheDirectory: await site([]),
          source: `git://127.0.0.1:${port}/gadgets.git`,
          timeoutSeconds: 1,
        }),
      ).rejects.toThrow("Git timed out after 1 seconds.");
    } finally {
      for (const socket of sockets) socket.destroy();
      server.close();
    }
  });

  it("keeps credentials of a source URL out of the error", async () => {
    const failure = await fetchPinnedCommit(pinned(), {
      cacheDirectory: await site([]),
      source: "git://user:synthetic-token@127.0.0.1:1/gadgets.git",
      timeoutSeconds: 30,
    }).catch((cause: Error) => cause);

    expect(failure).toBeInstanceOf(FetchError);
    expect((failure as Error).message).toContain("from git://127.0.0.1:1/gadgets.git");
    expect((failure as Error).message).not.toContain("synthetic-token");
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

    expect(result.ok).toBe(false);
    expect(result.findings.flatMap((f) => f.diagnostics.map((d) => [d.code, d.file]))).toEqual([
      ["import/fetch-failed", "product-docs.json"],
    ]);
  });

  it("fetches every product, also after one could not be fetched", async () => {
    const root = await site([
      { repository: "knotum/gadgets", commit: "0123456789abcdef0123456789abcdef01234567" },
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
    expect(result.findings.map((f) => f.pin?.repository)).toEqual(["knotum/gadgets", "knotum/broken"]);
  });

  it("says that a pin file cannot be read when it exists", async () => {
    const root = await mkdtemp(join(tmpdir(), "product-docs-site-"));
    scratch.push(root);
    await mkdir(join(root, "product-docs.json"));

    const result = await importProducts({ root });

    expect(result.findings.flatMap((f) => f.diagnostics.map((d) => d.code))).toEqual(["pins/unreadable"]);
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

  it("exits with 1 when a pinned commit cannot be fetched", async () => {
    const root = await site([
      { repository: "knotum/gadgets", commit: "0123456789abcdef0123456789abcdef01234567" },
    ]);
    const result = await run(root, ["--source", `knotum/gadgets=${gadgets.directory}`]);

    expect(result.code).toBe(1);
    expect(result.stdout).toContain("import/fetch-failed");
    expect(result.stdout).not.toContain("No products are pinned.");
  });

  it("resolves a relative source against the caller's directory", async () => {
    const root = await site([{ repository: "knotum/gadgets", commit: gadgets.head }]);
    let stdout = "";
    const code = await main(["import", "--source", `knotum/gadgets=./${basename(gadgets.directory)}`], {
      stdout: (text) => (stdout += text),
      stderr: () => undefined,
      cwd: dirname(gadgets.directory),
      root,
    });

    expect(code).toBe(0);
    expect(stdout).toContain("Imported knotum/gadgets");
  });

  it("takes several sources from the environment, separated by commas", async () => {
    const root = await site([{ repository: "knotum/gadgets", commit: gadgets.head }]);
    const result = await run(root, [], `knotum/gadgets=${gadgets.directory},knotum/other=${broken.directory}`);

    expect(result.code).toBe(1);
    expect(result.stdout).toContain("pins/unknown-source");
    expect(result.stdout).toContain("knotum/other");
  });

  it("generates the site files, and only validates with --check", async () => {
    const root = await site([{ repository: "knotum/gadgets", commit: gadgets.head }]);
    const source = ["--source", `knotum/gadgets=${gadgets.directory}`];

    const checked = await run(root, ["--check", ...source]);
    expect(checked.code).toBe(0);
    expect(checked.stdout).not.toContain("Generated");
    expect(await readdir(root)).toEqual([".cache", "product-docs.json"]);

    const written = await run(root, source);
    expect(written.stdout).toContain("Generated 19 files.");
    expect(await readFile(join(root, "content/export/gadgets/llms.txt"), "utf8")).toContain(
      "- [Assembly](https://docs.knotum.io/gadgets/assembly)",
    );
    expect(await readdir(join(root, "public/gadgets/assets"))).toEqual([
      "diagram.png",
      "example.yaml",
      "manual.pdf",
    ]);
  });

  it("keeps the generated files of the last valid import when an import fails", async () => {
    const root = await site([{ repository: "knotum/gadgets", commit: gadgets.head }]);
    await run(root, ["--source", `knotum/gadgets=${gadgets.directory}`]);
    const before = await readFile(join(root, "content/docs/gadgets/index.md"), "utf8");

    await writeFile(
      join(root, "product-docs.json"),
      JSON.stringify({ products: [{ repository: "knotum/broken", commit: broken.head }] }),
    );
    const failed = await run(root, ["--source", `knotum/broken=${broken.directory}`]);

    expect(failed.code).toBe(1);
    expect(failed.stdout).not.toContain("Generated");
    expect(await readFile(join(root, "content/docs/gadgets/index.md"), "utf8")).toBe(before);
    expect(await readdir(join(root, "content/docs"))).toEqual(["gadgets"]);
  });

  it("fails for pages that full texts cannot join, names the product and writes nothing", async () => {
    const { directory } = await fixtureRepository("gadgets");
    scratch.push(directory);
    const pages = join(directory, "docs", "public");
    for (const [page, target] of [
      ["assembly.md", "wiring.md"],
      ["wiring.md", "assembly.md"],
    ] as const) {
      const text = await readFile(join(pages, page), "utf8");
      await writeFile(join(pages, page), `${text}\nSee the [other guide].\n\n[other guide]: ${target}\n`);
    }
    git(directory, "commit", "--quiet", "--all", "--message=Labels");
    const head = git(directory, "rev-parse", "HEAD");
    const root = await site([{ repository: "knotum/gadgets", commit: head }]);
    const source = ["--source", `knotum/gadgets=${directory}`];

    const failed = await run(root, source);
    expect(failed.code).toBe(1);
    expect(failed.stdout).toContain(`knotum/gadgets at ${head.slice(0, 12)}:\n  docs/public/wiring.md:`);
    expect(failed.stdout).toContain("export/ambiguous-label");
    expect(failed.stdout).toContain("Import failed: 1 error, ");
    expect(failed.stdout).not.toContain("Generated");
    expect(await readdir(root)).toEqual([".cache", "product-docs.json"]);

    const report = JSON.parse((await run(root, ["--json", ...source])).stdout);
    expect(report.findings.at(-1)).toMatchObject({
      repository: "knotum/gadgets",
      commit: head,
      diagnostics: [{ code: "export/ambiguous-label" }],
    });

    // The product's own check finds it before a release.
    let stdout = "";
    const code = await main(["validate", directory], {
      stdout: (text) => (stdout += text),
      stderr: () => {},
      cwd: directory,
      root: directory,
    });
    expect(code).toBe(1);
    expect(stdout).toContain("export/ambiguous-label");
    expect(stdout).toContain("Invalid: knotum/gadgets");
  });

  it("exits with 2 for a source that is not a pair", async () => {
    const result = await run(await site([]), ["--source", "knotum/gadgets"]);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain("is not a source");
  });

  it("reports that no products are pinned", async () => {
    const result = await run(await site([]), []);

    expect(result).toMatchObject({
      code: 0,
      stdout: "No products are pinned.\nGenerated 2 files.\n",
    });
  });
});

describe("the build", () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));

  it("imports the pinned documentation before Next.js builds", async () => {
    const { scripts } = JSON.parse(await readFile(join(root, "package.json"), "utf8"));

    expect(scripts.build).toMatch(/^node src\/lib\/product-docs\/cli\.ts import && next build$/);
  });

  it("passes PRODUCT_DOCS_SOURCES to the command", async () => {
    const failure = await promisify(execFile)(
      process.execPath,
      [join(root, "src/lib/product-docs/cli.ts"), "import"],
      { env: { ...process.env, PRODUCT_DOCS_SOURCES: "not-a-pair" } },
    ).then(
      () => undefined,
      (cause: { code: number; stderr: string }) => cause,
    );

    expect(failure?.code).toBe(2);
    expect(failure?.stderr).toContain("is not a source");
  });
});
