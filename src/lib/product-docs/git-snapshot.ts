import { execFile } from "node:child_process";
import { realpath } from "node:fs/promises";
import { promisify } from "node:util";
import {
  FileIndex,
  type FileEntry,
  type RepositorySnapshot,
} from "./snapshot.ts";

const run = promisify(execFile);
const MAX_OUTPUT = 256 * 1024 * 1024;
const COMMIT_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/**
 * Variables that point Git at a repository, index or object store. Git
 * sets some of them for hooks, and they would override the directory that
 * a command names. Configuration that the caller passes on, such as proxy
 * settings in GIT_CONFIG_PARAMETERS, stays.
 */
const REPOSITORY_VARIABLES = [
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
  "GIT_DIR",
  "GIT_GRAFT_FILE",
  "GIT_IMPLICIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_NAMESPACE",
  "GIT_NO_REPLACE_OBJECTS",
  "GIT_OBJECT_DIRECTORY",
  "GIT_PREFIX",
  "GIT_REPLACE_REF_BASE",
  "GIT_SHALLOW_FILE",
  "GIT_WORK_TREE",
];

/** The environment for Git commands that must act on the directory they name. */
export function gitEnvironment(
  base: Readonly<Record<string, string | undefined>> = process.env,
): NodeJS.ProcessEnv {
  const env: Record<string, string | undefined> = { ...base };
  for (const name of REPOSITORY_VARIABLES) delete env[name];
  return env as NodeJS.ProcessEnv;
}

/** A failed Git command, with what Git printed. */
export class GitError extends Error {
  /** True when the `git` program could not be started. */
  readonly missing: boolean;

  constructor(message: string, missing: boolean) {
    super(message);
    this.missing = missing;
  }
}

export interface GitOptions {
  /**
   * Treat `directory` as the Git directory itself, as for a bare cache
   * repository. Git then never searches the parent directories, where it
   * could find and change another repository.
   */
  readonly gitDirectory?: boolean;
  /** Stop the command after this many seconds. */
  readonly timeoutSeconds?: number;
}

/**
 * Runs Git in `directory` and returns what it printed. Rejects with a
 * `GitError` that carries Git's own message.
 */
export async function git(
  directory: string,
  args: readonly string[],
  options: GitOptions = {},
): Promise<Buffer> {
  const location = options.gitDirectory
    ? [`--git-dir=${directory}`]
    : ["-C", directory];

  try {
    // Replace refs would swap in other content for an object.
    const { stdout } = await run(
      "git",
      ["--no-replace-objects", ...location, ...args],
      {
        encoding: "buffer",
        maxBuffer: MAX_OUTPUT,
        timeout: (options.timeoutSeconds ?? 0) * 1000,
        // Fail instead of asking for credentials when a repository is
        // private: neither on the terminal nor through a helper program.
        env: { ...gitEnvironment(), GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "" },
      },
    );
    return stdout;
  } catch (cause) {
    const failure = cause as NodeJS.ErrnoException & {
      stderr?: Buffer;
      killed?: boolean;
    };
    if (failure.code === "ENOENT") {
      throw new GitError("Git is not installed or not on the PATH.", true);
    }
    if (failure.killed && options.timeoutSeconds) {
      throw new GitError(`Git timed out after ${options.timeoutSeconds} seconds.`, false);
    }
    const printed = failure.stderr?.toString("utf8").trim();
    throw new GitError(printed || failure.message, false);
  }
}

/**
 * Reads committed objects from a local Git repository, so the content
 * matches the commit exactly regardless of the working tree.
 */
export class GitSnapshot implements RepositorySnapshot {
  readonly commit: string;
  readonly source = "git" as const;
  readonly #directory: string;
  readonly #options: GitOptions;
  #index: Promise<{ index: FileIndex; objects: Map<string, string> }> | undefined;

  private constructor(directory: string, commit: string, options: GitOptions) {
    this.#directory = directory;
    this.#options = options;
    this.commit = commit;
  }

  /** Resolves `revision` to a full commit SHA in the repository at `directory`. */
  static async open(
    directory: string,
    revision: string,
    options: GitOptions = {},
  ): Promise<GitSnapshot> {
    return new GitSnapshot(
      directory,
      await resolveCommit(directory, revision, options),
      options,
    );
  }

  listFiles(): Promise<FileIndex> {
    return this.#load().then(({ index }) => index);
  }

  async readFile(path: string): Promise<Uint8Array> {
    const { index, objects } = await this.#load();
    const object = objects.get(path);

    if (index.get(path)?.kind !== "file" || !object) {
      throw new Error(`No regular file at ${path} in commit ${this.commit}`);
    }

    return new Uint8Array(
      await git(this.#directory, ["cat-file", "blob", object], this.#options),
    );
  }

  #load() {
    this.#index ??= git(
      this.#directory,
      ["ls-tree", "-r", "-l", "-z", "--full-tree", this.commit],
      this.#options,
    ).then(parseTree);
    return this.#index;
  }
}

/** Resolves a revision such as `HEAD` or a short SHA to a full commit SHA. */
export async function resolveCommit(
  directory: string,
  revision: string,
  options: GitOptions = {},
): Promise<string> {
  const output = await git(
    directory,
    ["rev-parse", "--verify", "--quiet", "--end-of-options", `${revision}^{commit}`],
    options,
  ).catch((cause: GitError) => {
    if (cause.missing) throw cause;
    // Git prints nothing for an unknown revision and a reason otherwise.
    const reason = cause.message.startsWith("Command failed") ? "" : `: ${cause.message}`;
    throw new Error(`"${revision}" is not a commit in ${directory}${reason}`);
  });

  const commit = output.toString("utf8").trim();
  // `^HEAD` passes rev-parse as an exclusion and prints `^<sha>`.
  if (!COMMIT_SHA.test(commit)) {
    throw new Error(`"${revision}" does not name one commit in ${directory}`);
  }
  return commit;
}

/**
 * Returns the `owner/name` of the GitHub `origin` remote of the repository
 * whose top level is `directory`. Returns `undefined` when there is no such
 * remote or when `directory` only sits inside another repository.
 */
export async function githubRepositoryOf(
  directory: string,
): Promise<string | undefined> {
  if ((await workTreeProblem(directory)) !== undefined) return undefined;

  const url = await git(directory, ["remote", "get-url", "origin"])
    .then((output) => output.toString("utf8").trim())
    .catch(() => undefined);
  const match =
    url &&
    /^(?:https:\/\/github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec(
      url,
    );

  return match ? match[1] : undefined;
}

/**
 * Returns why `directory` is not the top level of a Git working tree, or
 * `undefined` when it is one. Throws when Git itself cannot be started.
 */
export async function workTreeProblem(
  directory: string,
): Promise<string | undefined> {
  let top: string;
  try {
    top = (await git(directory, ["rev-parse", "--show-toplevel"]))
      .toString("utf8")
      .trim();
  } catch (cause) {
    if (cause instanceof GitError && cause.missing) throw cause;
    return cause instanceof Error ? cause.message : String(cause);
  }

  return (await realpath(top)) === (await realpath(directory))
    ? undefined
    : `it sits inside the repository at ${top}`;
}

/** True when `directory` is the top level of a Git working tree. */
export async function isWorkTreeRoot(directory: string): Promise<boolean> {
  return (await workTreeProblem(directory)) === undefined;
}

function parseTree(output: Buffer): {
  index: FileIndex;
  objects: Map<string, string>;
} {
  const entries: FileEntry[] = [];
  const objects = new Map<string, string>();

  for (const record of output.toString("utf8").split("\0")) {
    if (!record) continue;
    // <mode> SP <type> SP <object> SP+ <size> TAB <path>
    const match = /^(\d+) (\w+) ([0-9a-f]+) +(\d+|-)\t(.*)$/s.exec(record);
    if (!match) throw new Error(`Unexpected git ls-tree output: ${record}`);

    const [, mode, , object, size, path] = match;
    if (!mode || !object || !size || path === undefined) continue;

    if (mode === "160000") {
      entries.push({ path, kind: "submodule", size: 0 });
    } else if (mode === "120000") {
      entries.push({ path, kind: "symlink", size: 0 });
    } else {
      entries.push({ path, kind: "file", size: Number(size) });
      objects.set(path, object);
    }
  }

  return { index: new FileIndex(entries), objects };
}
