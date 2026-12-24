import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { git, GitError, GitSnapshot, type GitOptions } from "./git-snapshot.ts";
import type { ProductPin } from "./pins.ts";

export interface FetchOptions {
  /** Directory that keeps one bare repository per product between runs. */
  readonly cacheDirectory: string;
  /**
   * Where to fetch from instead of github.com: a URL or the path of a local
   * clone. A local clone can hold commits that were never pushed.
   */
  readonly source?: string;
  /** Upper bound for one fetch, in seconds. */
  readonly timeoutSeconds?: number;
}

/** A pinned commit that could not be fetched, with Git's reason. */
export class FetchError extends Error {}

/** Longest time a fetch may take before the build gives up. */
const FETCH_TIMEOUT_SECONDS = 300;

/** The cache directory is a Git directory; Git must not look elsewhere. */
const CACHE: GitOptions = { gitDirectory: true };

/**
 * Makes the pinned commit available locally and opens it for reading. Only
 * that commit is fetched, never a branch or tag. A commit that the cache
 * holds completely is not fetched again.
 *
 * Commits from github.com and commits from another source are cached
 * apart, so a build without a source never passes on a commit that only a
 * local clone has.
 */
export async function fetchPinnedCommit(
  pin: ProductPin,
  options: FetchOptions,
): Promise<GitSnapshot> {
  const directory = join(
    options.cacheDirectory,
    options.source === undefined ? "github" : "source",
    `${pin.repository}.git`,
  );
  const source = options.source ?? `https://github.com/${pin.repository}.git`;
  // A fetch updates this ref last, so it marks a complete commit.
  const marker = `refs/pins/${pin.commit}`;

  try {
    if (!(await isRepository(directory))) {
      // The cache only saves time, so a damaged one is replaced.
      await rm(directory, { recursive: true, force: true });
      await mkdir(directory, { recursive: true });
      await git(directory, ["init", "--bare", "--quiet", "--object-format=sha1", directory], CACHE);
    }

    if (!(await has(directory, marker))) {
      await git(
        directory,
        [
          // Give up on a connection that stops sending.
          "-c",
          "http.lowSpeedLimit=1000",
          "-c",
          "http.lowSpeedTime=60",
          "fetch",
          "--quiet",
          "--depth=1",
          "--no-tags",
          "--no-write-fetch-head",
          "--end-of-options",
          source,
          `${pin.commit}:${marker}`,
        ],
        { ...CACHE, timeoutSeconds: options.timeoutSeconds ?? FETCH_TIMEOUT_SECONDS },
      );
    }

    const snapshot = await GitSnapshot.open(directory, marker, CACHE);
    // A pin names a commit. A tag object or another revision does not count.
    if (snapshot.commit !== pin.commit) {
      await git(directory, ["update-ref", "-d", marker], CACHE).catch(() => undefined);
      throw new FetchError(`${pin.commit} is not a commit in ${pin.repository}.`);
    }
    return snapshot;
  } catch (cause) {
    if (cause instanceof FetchError) throw cause;
    if (cause instanceof GitError && cause.missing) throw cause;
    const reason = cause instanceof Error ? cause.message : String(cause);
    throw new FetchError(
      withoutCredentials(
        `Cannot fetch commit ${pin.commit} of ${pin.repository} from ${source}: ${reason}`,
        source,
      ),
    );
  }
}

/**
 * Removes the user name and password of the source URL from a message,
 * wherever Git repeats them.
 */
function withoutCredentials(text: string, source: string): string {
  const credentials = /^[a-z][a-z0-9+.-]*:\/\/([^/\s@]*)@/i.exec(source)?.[1];
  return credentials ? text.replaceAll(`${credentials}@`, "") : text;
}

async function isRepository(directory: string): Promise<boolean> {
  return git(directory, ["rev-parse", "--git-dir"], CACHE).then(
    () => true,
    (cause) => {
      if (cause instanceof GitError && cause.missing) throw cause;
      return false;
    },
  );
}

async function has(directory: string, revision: string): Promise<boolean> {
  return git(directory, ["rev-parse", "--verify", "--quiet", `${revision}^{commit}`], CACHE).then(
    () => true,
    () => false,
  );
}
