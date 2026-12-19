import { execFile, execFileSync } from "node:child_process";
import { cp, mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { main } from "@/lib/product-docs/cli";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const fixtures = fileURLToPath(new URL("./fixtures", import.meta.url));
const cliPath = fileURLToPath(new URL("../../src/lib/product-docs/cli.ts", import.meta.url));

let scratch: string;

beforeEach(async () => {
  scratch = await mkdtemp(join(tmpdir(), "product-docs-cli-"));
});

afterEach(async () => {
  await rm(scratch, { recursive: true, force: true });
});

async function cli(...argv: string[]) {
  let stdout = "";
  let stderr = "";
  const code = await main(argv, {
    stdout: (text) => (stdout += text),
    stderr: (text) => (stderr += text),
    cwd: fixtures,
  });
  return { code, stdout, stderr };
}

const plain = (name: string, ...extra: string[]) => [
  name,
  "--working-tree",
  "--commit",
  COMMIT,
  "--repository",
  `knotum/${name}`,
  ...extra,
];

describe("product-docs CLI", () => {
  it("validates a directory and lists the published pages", async () => {
    const result = await cli("validate", ...plain("gadgets"));

    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain(
      "Valid: knotum/gadgets at 0123456789ab (working-tree) publishes 5 pages and 3 assets under /gadgets.",
    );
    expect(result.stdout).toContain("  /gadgets  Assemble your first gadget  (docs/public/index.md)");
    expect(result.stdout).toContain("  /gadgets/assets/manual.pdf  (application/pdf)");
  });

  it("reports findings with locations and exits with 1", async () => {
    const result = await cli("validate", ...plain("broken"));

    expect(result.code).toBe(1);
    expect(result.stdout).toContain(
      'docs/public/index.md:3:9 error link/missing-target "missing.md" resolves to docs/public/missing.md',
    );
    expect(result.stdout).toContain("Invalid: knotum/broken at 0123456789ab (working-tree): 7 errors, 0 warnings.");
  });

  it("prints a JSON report", async () => {
    const valid = JSON.parse((await cli("validate", ...plain("gadgets", "--json"))).stdout);
    const invalid = JSON.parse((await cli("validate", ...plain("broken", "--json"))).stdout);

    expect(valid).toMatchObject({
      ok: true,
      repository: "knotum/gadgets",
      commit: COMMIT,
      snapshot: "working-tree",
      product: "gadgets",
      diagnostics: [],
    });
    expect(valid.pages[0]).toEqual({
      url: "/gadgets",
      title: "Assemble your first gadget",
      sourcePath: "docs/public/index.md",
    });
    expect(invalid.ok).toBe(false);
    expect(invalid.diagnostics).toHaveLength(7);
    expect(invalid.diagnostics[0]).toMatchObject({ severity: "error", file: "docs/public/figures.md" });
  });

  it("stages a valid release and recognises a repeated run", async () => {
    const out = join(scratch, "staging");
    const first = await cli("stage", ...plain("gadgets", "--out", out));
    const second = await cli("stage", ...plain("gadgets", "--out", out));

    const directory = join(out, "gadgets", `${COMMIT}.working-tree`);
    expect(first.code).toBe(0);
    expect(first.stdout).toContain(`Staged (created): ${directory}`);
    expect(second.stdout).toContain(`Staged (unchanged): ${directory}`);
    expect(JSON.parse(await readFile(join(directory, "release.json"), "utf8"))).toMatchObject({
      product: "gadgets",
      origin: "https://docs.knotum.io",
    });
  });

  it("stages nothing for an invalid release and leaves earlier releases alone", async () => {
    const out = join(scratch, "staging");
    await cli("stage", ...plain("gadgets", "--out", out));
    const release = join(out, "gadgets", `${COMMIT}.working-tree`, "release.json");
    const before = await readFile(release);

    const result = await cli("stage", ...plain("broken", "--out", out));

    expect(result.code).toBe(1);
    expect(result.stdout).toContain("Nothing was staged.");
    expect(await readdir(out)).toEqual(["gadgets"]);
    expect(await readFile(release)).toEqual(before);
  });

  it("uses the given origin for exported links", async () => {
    const out = join(scratch, "staging");
    await cli("stage", ...plain("gadgets", "--out", out, "--origin", "http://localhost:3000"));

    const exported = await readFile(
      join(out, "gadgets", `${COMMIT}.working-tree`, "pages", "export", "wiring.md"),
      "utf8",
    );
    expect(exported).toContain("(http://localhost:3000/gadgets/reference)");
  });

  it("prints help", async () => {
    const result = await cli("--help");

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Usage: pnpm product-docs <validate|stage> <repository> [options]");
  });

  it.each([
    [[], "Missing command."],
    [["publish", "gadgets"], 'Unknown command "publish".'],
    [["validate"], "Missing repository directory."],
    [["validate", "gadgets", "extra"], "Unexpected arguments: extra"],
    [["validate", "gadgets", "--force"], "Unknown option '--force'"],
  ])("rejects the arguments %j with exit status 2", async (argv, message) => {
    const result = await cli(...argv);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain(message);
    expect(result.stderr).toContain("Usage:");
  });

  it.each([
    [["validate", "gadgets", "--repository", "knotum/gadgets"], "is not the top level of a Git repository"],
    [["validate", "gadgets", "--working-tree", "--repository", "knotum/gadgets"], "Pass --commit <full sha>"],
    [["validate", "gadgets", "--working-tree", "--commit", COMMIT], "Pass --repository <owner/name>"],
    [["validate", ...plain("gadgets", "--origin", "http://docs.knotum.io")], "is not a public origin"],
  ])("explains environment problems %j with exit status 2", async (argv, message) => {
    const result = await cli(...argv);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain(message);
  });

  it("reads a Git repository at a commit and derives the repository from origin", async () => {
    const repo = join(scratch, "gadgets");
    await cp(join(fixtures, "gadgets"), repo, { recursive: true });
    const git = (...args: string[]) =>
      execFileSync(
        "git",
        ["-C", repo, "-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args],
        { encoding: "utf8" },
      ).trim();
    git("init", "--quiet", "--initial-branch=main");
    git("remote", "add", "origin", "https://github.com/knotum/gadgets.git");
    git("add", "--all");
    git("commit", "--quiet", "--message=Docs");
    const head = git("rev-parse", "HEAD");

    // An uncommitted break must not affect a Git import.
    await rm(join(repo, "docs", "public", "wiring.md"));

    const committed = await main(["validate", repo], {
      stdout: () => {},
      stderr: () => {},
      cwd: scratch,
    });
    let output = "";
    const workingTree = await main(["validate", repo, "--working-tree", "--json"], {
      stdout: (text) => (output += text),
      stderr: () => {},
      cwd: scratch,
    });

    expect(committed).toBe(0);
    expect(workingTree).toBe(1);
    expect(JSON.parse(output)).toMatchObject({
      repository: "knotum/gadgets",
      commit: head,
      snapshot: "working-tree",
      diagnostics: [{ code: "page/missing" }],
    });
  });

  it("runs as a script on Node without a TypeScript runtime", async () => {
    const run = promisify(execFile);
    const { stdout, stderr } = await run(process.execPath, [cliPath, "validate", ...plain("gadgets")], {
      cwd: fixtures,
      env: { ...process.env, INIT_CWD: fixtures },
    });

    expect(stdout).toContain("Valid: knotum/gadgets");
    expect(stderr).not.toMatch(/Warning|ExperimentalWarning|MODULE_TYPELESS/);

    const failure = await run(process.execPath, [cliPath, "validate", ...plain("broken")], {
      cwd: fixtures,
      env: { ...process.env, INIT_CWD: fixtures },
    }).catch((error: { code: number }) => error);
    expect(failure).toMatchObject({ code: 1 });
    expect(await stat(cliPath)).toBeTruthy();
  });
});
