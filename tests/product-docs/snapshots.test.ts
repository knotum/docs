import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DirectorySnapshot } from "@/lib/product-docs/directory-snapshot";
import {
  GitSnapshot,
  githubRepositoryOf,
  isWorkTreeRoot,
  listWorkTreeFiles,
  resolveCommit,
} from "@/lib/product-docs/git-snapshot";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
let repo: string;
let head: string;

function git(...args: string[]): string {
  return execFileSync(
    "git",
    [
      "-C",
      repo,
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    { encoding: "utf8" },
  ).trim();
}

async function write(path: string, content: string): Promise<void> {
  const target = join(repo, ...path.split("/"));
  await mkdir(join(target, ".."), { recursive: true });
  await writeFile(target, content);
}

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

beforeAll(async () => {
  repo = await mkdtemp(join(tmpdir(), "product-docs-git-"));
  git("init", "--quiet", "--initial-branch=main");
  await write("docs/public/index.md", "# Committed\n");
  await write("README.md", "# Readme\n");
  await write(".gitignore", "build/\nnode_modules/\n");
  await symlink("README.md", join(repo, "docs", "readme-link.md"));
  git("add", "--all");
  git("commit", "--quiet", "--message=Initial");
  head = git("rev-parse", "HEAD");

  // Working-tree changes that a Git snapshot must not see.
  await write("docs/public/index.md", "# Uncommitted\n");
  await write("docs/public/new.md", "# New\n");
  await write("build/output.md", "# Ignored\n");
  await write("node_modules/pkg/index.md", "# Dependency\n");
});

afterAll(async () => {
  await rm(repo, { recursive: true, force: true });
});

describe("GitSnapshot", () => {
  it("reads committed content and ignores the working tree", async () => {
    const snapshot = await GitSnapshot.open(repo, "HEAD");
    const files = await snapshot.listFiles();

    expect(snapshot.commit).toBe(head);
    expect(snapshot.source).toBe("git");
    expect(text(await snapshot.readFile("docs/public/index.md"))).toBe("# Committed\n");
    expect(files.get("docs/public/index.md")).toEqual({
      path: "docs/public/index.md",
      kind: "file",
      size: 12,
    });
    expect(files.get("docs/public/new.md")).toBeUndefined();
    expect(files.isDirectory("docs/public")).toBe(true);
  });

  it("reports symbolic links without following them", async () => {
    const snapshot = await GitSnapshot.open(repo, head.slice(0, 7));
    const files = await snapshot.listFiles();

    expect(files.get("docs/readme-link.md")?.kind).toBe("symlink");
    await expect(snapshot.readFile("docs/readme-link.md")).rejects.toThrow(/No regular file/);
    await expect(snapshot.readFile("missing.md")).rejects.toThrow(/No regular file/);
  });

  it.each(["does-not-exist", "--output=/tmp/x", "HEAD~5"])(
    "rejects the revision %s",
    async (revision) => {
      await expect(resolveCommit(repo, revision)).rejects.toThrow(/is not a commit/);
    },
  );
});

describe("working tree helpers", () => {
  it("lists tracked and untracked files but not ignored ones", async () => {
    expect((await listWorkTreeFiles(repo)).sort()).toEqual([
      ".gitignore",
      "README.md",
      "docs/public/index.md",
      "docs/public/new.md",
      "docs/readme-link.md",
    ]);
  });

  it("recognises the top level of a working tree only", async () => {
    expect(await isWorkTreeRoot(repo)).toBe(true);
    expect(await isWorkTreeRoot(join(repo, "docs"))).toBe(false);
    expect(await isWorkTreeRoot(tmpdir())).toBe(false);
  });

  it.each([
    ["https://github.com/knotum/gadgets.git", "knotum/gadgets"],
    ["git@github.com:knotum/gadgets.git", "knotum/gadgets"],
    ["https://github.com/knotum/gadgets", "knotum/gadgets"],
    ["https://gitlab.com/knotum/gadgets.git", undefined],
  ])("derives the GitHub repository from %s", async (url, expected) => {
    git("remote", "add", "origin", url);
    try {
      expect(await githubRepositoryOf(repo)).toBe(expected);
    } finally {
      git("remote", "remove", "origin");
    }
  });

  it("returns nothing without an origin remote", async () => {
    expect(await githubRepositoryOf(repo)).toBeUndefined();
  });

  it("ignores the remote of an enclosing repository", async () => {
    git("remote", "add", "origin", "https://github.com/knotum/docs.git");
    try {
      expect(await githubRepositoryOf(join(repo, "docs"))).toBeUndefined();
    } finally {
      git("remote", "remove", "origin");
    }
  });
});

describe("DirectorySnapshot", () => {
  it("reads files from disk and attributes them to the given commit", async () => {
    const snapshot = await DirectorySnapshot.open(repo, { commit: COMMIT });
    const files = await snapshot.listFiles();

    expect(snapshot.commit).toBe(COMMIT);
    expect(snapshot.source).toBe("working-tree");
    expect(text(await snapshot.readFile("docs/public/index.md"))).toBe("# Uncommitted\n");
    expect(files.get("docs/public/new.md")?.kind).toBe("file");
    expect(files.get("docs/readme-link.md")?.kind).toBe("symlink");
    expect(files.get("node_modules/pkg/index.md")).toBeUndefined();
    expect([...files].some((entry) => entry.path.startsWith(".git/"))).toBe(false);
  });

  it("limits the snapshot to the given paths", async () => {
    const snapshot = await DirectorySnapshot.open(repo, {
      commit: COMMIT,
      paths: await listWorkTreeFiles(repo),
    });
    const files = await snapshot.listFiles();

    expect(files.get("build/output.md")).toBeUndefined();
    expect(files.get("docs/public/new.md")?.kind).toBe("file");
  });

  it("does not follow symbolic links in parent directories", async () => {
    const outside = await mkdtemp(join(tmpdir(), "product-docs-outside-"));
    try {
      await writeFile(join(outside, "secret.md"), "# Secret\n");
      await symlink(outside, join(repo, "docs", "linked"));

      const listed = await DirectorySnapshot.open(repo, {
        commit: COMMIT,
        paths: ["docs/linked/secret.md"],
      });
      const walked = await DirectorySnapshot.open(repo, { commit: COMMIT });

      expect((await listed.listFiles()).get("docs/linked/secret.md")?.kind).toBe("symlink");
      await expect(listed.readFile("docs/linked/secret.md")).rejects.toThrow(/No regular file/);
      expect((await walked.listFiles()).get("docs/linked")?.kind).toBe("symlink");
      expect((await walked.listFiles()).get("docs/linked/secret.md")).toBeUndefined();
    } finally {
      await rm(join(repo, "docs", "linked"), { force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });

  it("never reads files outside its listing", async () => {
    const snapshot = await DirectorySnapshot.open(repo, { commit: COMMIT, paths: ["README.md"] });

    await expect(snapshot.readFile("../etc/passwd")).rejects.toThrow(/No regular file/);
    await expect(snapshot.readFile("docs/readme-link.md")).rejects.toThrow(/No regular file/);
  });
});
