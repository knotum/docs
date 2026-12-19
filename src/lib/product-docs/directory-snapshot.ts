import { lstat, readdir, readFile, realpath } from "node:fs/promises";
import { dirname, join, sep } from "node:path";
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
  /** Root with symbolic links resolved. */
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
    const realRoot = await realpath(root);
    const paths = options.paths ?? (await walk(realRoot));
    const entries: FileEntry[] = [];

    for (const path of paths) {
      const full = join(realRoot, ...path.split("/"));
      const stats = await lstat(full).catch(() => undefined);
      // lstat follows symbolic links in parent directories. A path whose
      // parent leads elsewhere is not a regular file of this repository.
      const parent = await realpath(dirname(full)).catch(() => undefined);
      const contained = parent !== undefined && isInside(realRoot, parent);

      // Deleted tracked files, sockets and devices are not content.
      if (stats && (!contained || stats.isSymbolicLink())) {
        entries.push({ path, kind: "symlink", size: 0 });
      } else if (stats?.isFile()) {
        entries.push({ path, kind: "file", size: stats.size });
      } else if (stats?.isDirectory()) {
        // Git lists nested repositories and submodules as directories.
        entries.push({ path, kind: "submodule", size: 0 });
      }
    }

    return new DirectorySnapshot(realRoot, options.commit, new FileIndex(entries));
  }

  async listFiles(): Promise<FileIndex> {
    return this.#index;
  }

  async readFile(path: string): Promise<Uint8Array> {
    if (this.#index.get(path)?.kind !== "file") {
      throw new Error(`No regular file at ${path}`);
    }

    // Check again in case the tree changed after the listing.
    const full = await realpath(join(this.#root, ...path.split("/")));
    if (!isInside(this.#root, full)) {
      throw new Error(`${path} resolves outside the repository`);
    }
    return new Uint8Array(await readFile(full));
  }
}

function isInside(root: string, path: string): boolean {
  return path === root || path.startsWith(root.endsWith(sep) ? root : `${root}${sep}`);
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
