import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  GitSnapshot,
  gitEnvironment,
  githubRepositoryOf,
  isWorkTreeRoot,
  resolveCommit,
  workTreeProblem,
} from "@/lib/product-docs/git-snapshot";
import { git as gitIn } from "./fixture";

let repo: string;
let head: string;

const git = (...args: string[]) => gitIn(repo, ...args);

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
  await symlink("README.md", join(repo, "docs", "readme-link.md"));
  git("add", "--all");
  git("commit", "--quiet", "--message=Initial");
  head = git("rev-parse", "HEAD");

  // Working-tree changes that a Git snapshot must not see.
  await write("docs/public/index.md", "# Uncommitted\n");
  await write("docs/public/new.md", "# New\n");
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

describe("GitSnapshot isolation", () => {
  it("reads the original object when a replace ref exists", async () => {
    const path = "README.md";
    const blob = git("rev-parse", `HEAD:${path}`);
    await write("replacement.txt", "replaced\n");
    const other = git("hash-object", "-w", "replacement.txt");
    git("replace", blob, other);
    try {
      const snapshot = await GitSnapshot.open(repo, "HEAD");
      expect(text(await snapshot.readFile(path))).toBe("# Readme\n");
    } finally {
      git("replace", "-d", blob);
    }
  });

  it("drops the variables that point Git at a repository", () => {
    const env = gitEnvironment({
      GIT_DIR: "/x/.git",
      GIT_WORK_TREE: "/x",
      GIT_CONFIG_PARAMETERS: "'http.proxy=http://proxy.example'",
      PATH: "/bin",
    });

    expect(env).toEqual({
      GIT_CONFIG_PARAMETERS: "'http.proxy=http://proxy.example'",
      PATH: "/bin",
    });
  });

  it("says why a directory is not a repository", async () => {
    expect(await workTreeProblem(repo)).toBeUndefined();
    expect(await workTreeProblem(join(repo, "docs"))).toContain("sits inside the repository");
    expect(await workTreeProblem(tmpdir())).toMatch(/not a git repository/i);
  });
});

describe("repository helpers", () => {
  it("recognises the top level of a working tree only", async () => {
    expect(await isWorkTreeRoot(repo)).toBe(true);
    expect(await isWorkTreeRoot(join(repo, "docs"))).toBe(false);
    expect(await isWorkTreeRoot(tmpdir())).toBe(false);
  });

  it.each([
    ["https://github.com/knotum/gadgets.git", "knotum/gadgets"],
    ["git@github.com:knotum/gadgets.git", "knotum/gadgets"],
    ["https://github.com/knotum/gadgets", "knotum/gadgets"],
    ["ssh://git@github.com/knotum/gadgets.git", "knotum/gadgets"],
    ["https://gitlab.com/knotum/gadgets.git", undefined],
    ["https://notgithub.com/knotum/gadgets.git", undefined],
    ["https://example.com/github.com/knotum/gadgets", undefined],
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
