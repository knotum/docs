import { execFileSync } from "node:child_process";
import { cp, mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gitEnvironment } from "@/lib/product-docs/git-snapshot";
import { MemorySnapshot } from "@/lib/product-docs/snapshot";

/** Commit that in-memory fixture snapshots claim to represent. */
export const COMMIT = "0123456789abcdef0123456789abcdef01234567";

/** Directory of a synthetic product under `tests/product-docs/fixtures`. */
export function fixturePath(name: string): string {
  return fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
}

/** Loads a fixture product into memory, attributed to `COMMIT`. */
export async function fixtureSnapshot(name: string): Promise<MemorySnapshot> {
  const root = fixturePath(name);
  const files: Record<string, Uint8Array> = {};

  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const full = join(entry.parentPath, entry.name);
    files[full.slice(root.length + 1).split("\\").join("/")] = await readFile(full);
  }

  return new MemorySnapshot({ commit: COMMIT, files });
}

/**
 * Runs Git in `directory` with a fixed identity, without signing and
 * without the configuration or repository variables of the caller.
 */
export function git(directory: string, ...args: string[]): string {
  return execFileSync(
    "git",
    [
      "-C",
      directory,
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    {
      encoding: "utf8",
      env: {
        ...gitEnvironment(),
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CONFIG_NOSYSTEM: "1",
      },
    },
  ).trim();
}

/**
 * Copies a fixture product into a new Git repository with one commit and a
 * GitHub `origin` remote. The caller removes `directory` afterwards.
 */
export async function fixtureRepository(
  name: string,
): Promise<{ directory: string; head: string }> {
  const directory = await mkdtemp(join(tmpdir(), `product-docs-${name}-`));
  await cp(fixturePath(name), directory, { recursive: true });
  git(directory, "init", "--quiet", "--initial-branch=main");
  git(directory, "remote", "add", "origin", `https://github.com/knotum/${name}.git`);
  git(directory, "add", "--all");
  git(directory, "commit", "--quiet", "--message=Docs");

  return { directory, head: git(directory, "rev-parse", "HEAD") };
}
