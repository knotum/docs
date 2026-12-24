/**
 * Read-only view of a product repository at one commit. The importer reads
 * product content only through this interface, so validation never depends on
 * where the files come from.
 */

export type FileKind = "file" | "symlink" | "submodule";

export interface FileEntry {
  /** Repository-relative POSIX path without a leading slash. */
  readonly path: string;
  readonly kind: FileKind;
  /** Size in bytes; 0 for symbolic links and submodules. */
  readonly size: number;
}

/**
 * `git` snapshots read committed objects and match `commit` exactly.
 * `memory` snapshots hold content a caller supplies and only claim `commit`.
 */
export type SnapshotSource = "git" | "memory";

export interface RepositorySnapshot {
  /** Full commit SHA that the snapshot represents. */
  readonly commit: string;
  readonly source: SnapshotSource;
  listFiles(): Promise<FileIndex>;
  /** Reads a regular file. Rejects for missing paths and non-regular files. */
  readFile(path: string): Promise<Uint8Array>;
}

/** Lookup table over the files of a snapshot, including implied directories. */
export class FileIndex implements Iterable<FileEntry> {
  readonly #files = new Map<string, FileEntry>();
  readonly #directories = new Set<string>();

  constructor(entries: Iterable<FileEntry>) {
    for (const entry of entries) {
      this.#files.set(entry.path, entry);

      const segments = entry.path.split("/");
      for (let length = 1; length < segments.length; length++) {
        this.#directories.add(segments.slice(0, length).join("/"));
      }
    }
  }

  get size(): number {
    return this.#files.size;
  }

  get(path: string): FileEntry | undefined {
    return this.#files.get(path);
  }

  isDirectory(path: string): boolean {
    return path === "" || this.#directories.has(path);
  }

  [Symbol.iterator](): Iterator<FileEntry> {
    return this.#files.values();
  }
}

export interface MemorySnapshotOptions {
  readonly commit: string;
  /** Regular files keyed by repository-relative path. */
  readonly files: Readonly<Record<string, string | Uint8Array>>;
  /** Paths that exist as symbolic links or submodules instead of files. */
  readonly special?: Readonly<Record<string, Exclude<FileKind, "file">>>;
}

/** In-memory snapshot for tests and callers that already hold the content. */
export class MemorySnapshot implements RepositorySnapshot {
  readonly commit: string;
  readonly source = "memory" as const;
  readonly #contents = new Map<string, Uint8Array>();
  readonly #index: FileIndex;

  constructor(options: MemorySnapshotOptions) {
    this.commit = options.commit;
    const entries: FileEntry[] = [];
    const encoder = new TextEncoder();

    for (const [path, content] of Object.entries(options.files)) {
      const bytes =
        typeof content === "string" ? encoder.encode(content) : content;
      this.#contents.set(path, bytes);
      entries.push({ path, kind: "file", size: bytes.byteLength });
    }

    for (const [path, kind] of Object.entries(options.special ?? {})) {
      if (this.#contents.has(path)) {
        throw new Error(`${path} cannot be both a file and a ${kind}.`);
      }
      entries.push({ path, kind, size: 0 });
    }

    this.#index = new FileIndex(entries);
  }

  async listFiles(): Promise<FileIndex> {
    return this.#index;
  }

  async readFile(path: string): Promise<Uint8Array> {
    const content = this.#contents.get(path);
    if (!content) throw new Error(`No regular file at ${path}`);
    return content;
  }
}
