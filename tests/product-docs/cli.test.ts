import { execFile } from "node:child_process";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { main } from "@/lib/product-docs/cli";
import { fixturePath, fixtureRepository } from "./fixture";

const cliPath = fileURLToPath(new URL("../../src/lib/product-docs/cli.ts", import.meta.url));

let gadgets: { directory: string; head: string };
let broken: { directory: string; head: string };

beforeAll(async () => {
  gadgets = await fixtureRepository("gadgets");
  broken = await fixtureRepository("broken");
});

afterAll(async () => {
  await rm(gadgets.directory, { recursive: true, force: true });
  await rm(broken.directory, { recursive: true, force: true });
});

async function cli(...argv: string[]) {
  let stdout = "";
  let stderr = "";
  const code = await main(argv, {
    stdout: (text) => (stdout += text),
    stderr: (text) => (stderr += text),
    cwd: gadgets.directory,
    root: gadgets.directory,
  });
  return { code, stdout, stderr };
}

describe("product-docs CLI", () => {
  it("validates a repository at HEAD and lists the published pages", async () => {
    const result = await cli("validate", ".");

    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain(
      `Valid: knotum/gadgets at ${gadgets.head.slice(0, 12)} publishes 5 pages and 3 assets under /gadgets.`,
    );
    expect(result.stdout).toContain("  /gadgets  Assemble your first gadget  (docs/public/index.md)");
    expect(result.stdout).toContain("  /gadgets/assets/manual.pdf  (application/pdf)");
  });

  it("reports findings with locations and exits with 1", async () => {
    const result = await cli("validate", broken.directory);

    expect(result.code).toBe(1);
    expect(result.stdout).toContain(
      'docs/public/index.md:3:9 error link/missing-target "missing.md" resolves to docs/public/missing.md',
    );
    expect(result.stdout).toContain(
      `Invalid: knotum/broken at ${broken.head.slice(0, 12)}: 7 errors, 0 warnings.`,
    );
  });

  it("prints a JSON report", async () => {
    const valid = JSON.parse((await cli("validate", ".", "--json")).stdout);
    const invalid = JSON.parse((await cli("validate", broken.directory, "--json")).stdout);

    expect(valid).toMatchObject({
      ok: true,
      repository: "knotum/gadgets",
      commit: gadgets.head,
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

  it("reads the commit and ignores uncommitted changes", async () => {
    const { directory } = await fixtureRepository("gadgets");
    try {
      await rm(join(directory, "docs", "public", "wiring.md"));

      const result = await main(["validate", directory, "--commit", "HEAD"], {
        stdout: () => {},
        stderr: () => {},
        cwd: directory,
        root: directory,
      });
      expect(result).toBe(0);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("uses the given repository name for the URL prefix", async () => {
    const result = await cli("validate", ".", "--repository", "knotum/widgets");

    expect(result.stdout).toContain("under /widgets.");
  });

  it("prints help", async () => {
    const result = await cli("--help");

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Usage: pnpm product-docs <command> [options]");
  });

  it.each([
    [[], "Missing command."],
    [["publish", "."], 'Unknown command "publish".'],
    [["validate"], "Missing repository directory."],
    [["validate", ".", "extra"], "Unexpected arguments: extra"],
    [["validate", ".", "--force"], "Unknown option '--force'"],
    [["validate", ".", "--source", "knotum/gadgets=."], "--source and --check belong to the import command."],
    [["import", "extra"], "Unexpected arguments: extra"],
    [["import", "--commit", "HEAD"], "--commit and --repository belong to the validate command."],
  ])("rejects the arguments %j with exit status 2", async (argv, message) => {
    const result = await cli(...argv);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain(message);
    expect(result.stderr).toContain("Usage:");
  });

  it.each([
    [["validate", fixturePath("gadgets")], "is not the top level of a Git repository"],
    [["validate", ".", "--commit", "no-such-revision"], "is not a commit"],
    [["validate", ".", "--commit", "^HEAD"], "does not name one commit"],
    [["validate", ".", "--repository", "gadgets"], "is not a GitHub owner/name"],
    [["validate", ".", "--repository", "https://github.com/knotum/gadgets"], "is not a GitHub owner/name"],
  ])("explains environment problems %j with exit status 2", async (argv, message) => {
    const result = await cli(...argv);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain(message);
  });

  it("runs as a script on Node without a TypeScript runtime", async () => {
    const run = promisify(execFile);
    const { stdout, stderr } = await run(process.execPath, [cliPath, "validate", gadgets.directory]);

    expect(stdout).toContain("Valid: knotum/gadgets");
    expect(stderr).not.toMatch(/Warning|ExperimentalWarning|MODULE_TYPELESS/);

    const failure = await run(process.execPath, [cliPath, "validate", broken.directory]).catch(
      (error: { code: number }) => error,
    );
    expect(failure).toMatchObject({ code: 1 });
    // Two Node processes start here, which takes long on a busy machine.
  }, 30_000);

  it("runs through a symbolic link to the checkout", async () => {
    const run = promisify(execFile);
    const scratch = await mkdtemp(join(tmpdir(), "product-docs-link-"));
    try {
      const link = join(scratch, "checkout");
      await symlink(fileURLToPath(new URL("../..", import.meta.url)), link);
      const failure = await run(process.execPath, [
        join(link, "src/lib/product-docs/cli.ts"),
        "validate",
        broken.directory,
      ]).catch((error: { code: number; stdout: string }) => error);

      expect(failure).toMatchObject({ code: 1 });
      expect(failure.stdout).toContain("Invalid: knotum/broken");
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  }, 30_000);

  it("ignores Git variables that point at another repository", async () => {
    const run = promisify(execFile);
    const { stdout } = await run(process.execPath, [cliPath, "validate", gadgets.directory], {
      env: { ...process.env, GIT_DIR: join(broken.directory, ".git") },
    });

    expect(stdout).toContain("Valid: knotum/gadgets");
  });

  it("prints titles and findings from the product on one line each", async () => {
    const repo = await fixtureRepository("gadgets");
    try {
      await writeFile(
        join(repo.directory, "docs/public/index.md"),
        "# Start \u001b[31mred\n\nSee [g](a%0A::error%20file=x::spoofed).\n",
      );
      const run = promisify(execFile);
      await run("git", ["-C", repo.directory, "-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-qam", "x"]);
      const result = await cli("validate", repo.directory);

      expect(result.stdout).not.toContain("\u001b");
      expect(result.stdout).not.toMatch(/^::error/m);
      expect(result.stdout).toContain("\\u000a::error file=x::spoofed");
    } finally {
      await rm(repo.directory, { recursive: true, force: true });
    }
  });
});
