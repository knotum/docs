import { lstat, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  FileIndex,
  type FileEntry,
  type RepositorySnapshot,
} from "./snapshot.ts";

/** Directories never treated as repository content. */
const SKIPPED_DIRECTORIES = new Set([".git", "node_modules"]);

export interface DirectorySnapshotOptions {
  /** Full commit SHA the files are attributed to. */
  readonly commit: string;
  /**
   * Repository-relative paths to include. Without a list, the directory is
   * walked recursively, skipping `.git` and `node_modules`.
   */
  readonly paths?: readonly string[];
}

/**
 * Reads files from a directory on disk. Useful for previews and fixtures;
 * unlike `GitSnapshot`, the content only claims to match `commit`.
 */
export class DirectorySnapshot implements RepositorySnapshot {
  readonly commit: string;
  readonly source = "working-tree" as const;
  readonly #root: string;
  readonly #index: FileIndex;

  private constructor(root: string, commit: string, index: FileIndex) {
    this.#root = root;
    this.commit = commit;
    this.#index = index;
  }

  static async open(
    root: string,
    options: DirectorySnapshotOptions,
  ): Promise<DirectorySnapshot> {
    const paths = options.paths ?? (await walk(root));
    const entries: FileEntry[] = [];

    for (const path of paths) {
      const stats = await lstat(join(root, ...path.split("/"))).catch(
        () => undefined,
      );
      // Deleted tracked files, sockets and devices are not content.
      if (stats?.isSymbolicLink()) {
        entries.push({ path, kind: "symlink", size: 0 });
      } else if (stats?.isFile()) {
        entries.push({ path, kind: "file", size: stats.size });
      } else if (stats?.isDirectory()) {
        // Git lists nested repositories and submodules as directories.
        entries.push({ path, kind: "submodule", size: 0 });
      }
    }

    return new DirectorySnapshot(root, options.commit, new FileIndex(entries));
  }

  async listFiles(): Promise<FileIndex> {
    return this.#index;
  }

  async readFile(path: string): Promise<Uint8Array> {
    // Only listed regular files are readable, so paths cannot escape the root.
    if (this.#index.get(path)?.kind !== "file") {
      throw new Error(`No regular file at ${path}`);
    }
    return new Uint8Array(await readFile(join(this.#root, ...path.split("/"))));
  }
}

async function walk(root: string, prefix = ""): Promise<string[]> {
  const directory = prefix ? join(root, ...prefix.split("/")) : root;
  const paths: string[] = [];

  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;

    if (entry.isDirectory()) {
      if (!SKIPPED_DIRECTORIES.has(entry.name)) {
        paths.push(...(await walk(root, path)));
      }
    } else {
      paths.push(path);
    }
  }

  return paths.sort();
}
