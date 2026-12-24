import { access, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { git, GitError, GitSnapshot } from "./git-snapshot.ts";
import type { ProductPin } from "./pins.ts";

export interface FetchOptions {
  /** Directory that keeps one bare repository per product between runs. */
  readonly cacheDirectory: string;
  /**
   * Where to fetch from instead of github.com: a URL or the path of a local
   * clone. A local clone can hold commits that were never pushed.
   */
  readonly source?: string;
}

/** A pinned commit that could not be fetched, with Git's reason. */
export class FetchError extends Error {}

/**
 * Makes the pinned commit available locally and opens it for reading. Only
 * that commit is fetched, never a branch or tag, and a commit that the
 * cache already holds is not fetched again.
 */
export async function fetchPinnedCommit(
  pin: ProductPin,
  options: FetchOptions,
): Promise<GitSnapshot> {
  const directory = join(options.cacheDirectory, `${pin.repository}.git`);
  const source = options.source ?? `https://github.com/${pin.repository}.git`;

  try {
    if (!(await exists(join(directory, "HEAD")))) {
      await mkdir(directory, { recursive: true });
      await git(directory, ["init", "--bare", "--quiet"]);
    }

    if (!(await hasCommit(directory, pin.commit))) {
      await git(directory, [
        "fetch",
        "--quiet",
        "--depth=1",
        "--no-tags",
        "--no-write-fetch-head",
        "--end-of-options",
        source,
        pin.commit,
      ]);
    }

    const snapshot = await GitSnapshot.open(directory, pin.commit);
    // A pin names a commit. A tag object or another revision does not count.
    if (snapshot.commit !== pin.commit) {
      throw new FetchError(`${pin.commit} is not a commit in ${pin.repository}.`);
    }
    return snapshot;
  } catch (cause) {
    if (cause instanceof FetchError) throw cause;
    if (cause instanceof GitError && cause.missing) throw cause;
    const reason = cause instanceof Error ? cause.message : String(cause);
    throw new FetchError(
      `Cannot fetch commit ${pin.commit} of ${pin.repository} from ${source}: ${reason}`,
    );
  }
}

async function hasCommit(directory: string, commit: string): Promise<boolean> {
  return git(directory, ["cat-file", "-e", `${commit}^{commit}`]).then(
    () => true,
    () => false,
  );
}

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}
