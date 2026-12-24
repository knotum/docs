import {
  compareVersions,
  isVersion,
  parsePins,
  PINS_PATH,
  type ProductPin,
} from "./pins.ts";

/** A release that a product announces. Every field is untrusted. */
export interface ReleaseNotice {
  /** GitHub `owner/name` of the product. */
  readonly repository: string;
  /** Released version without a leading `v`. */
  readonly version: string;
  /** Full SHA of the commit that the release tag points at. */
  readonly commit: string;
}

/** A notice that the pin workflow refuses, with the reason. */
export class PinError extends Error {}

/** What the pin workflow asks GitHub about a product repository. */
export interface ProductRepository {
  /**
   * Commit that the tag `v<version>` points at, or `undefined` when the
   * repository has no such tag.
   */
  releaseCommit(repository: string, version: string): Promise<string | undefined>;
  /** Whether `commit` is on the default branch of the repository. */
  onDefaultBranch(repository: string, commit: string): Promise<boolean>;
}

/** An open pin pull request of one product. */
export interface OpenPinPullRequest {
  readonly number: number;
  readonly url: string;
  /** The pin file on its branch, or `undefined` when it cannot be read. */
  readonly pins: string | undefined;
}

/** One commit that changes the pin file, and the pull request for it. */
export interface PinChange {
  readonly branch: string;
  /** Commit on the default branch that the pin commit follows. */
  readonly base: string;
  /** New content of the pin file. */
  readonly pins: string;
  /** Commit message and pull request title. */
  readonly title: string;
  readonly body: string;
  /** Number of the open pin pull request to update instead of opening one. */
  readonly pullRequest?: number;
}

/** The documentation repository, where the pins live. */
export interface SiteRepository {
  /** Head of the default branch and the pin file there. */
  base(): Promise<{ readonly commit: string; readonly pins: string }>;
  /** The open pin pull request from `branch` in this repository, if any. */
  openPullRequest(branch: string): Promise<OpenPinPullRequest | undefined>;
  /** Commits the change to the branch, opens or updates the pull request and returns its URL. */
  publish(change: PinChange): Promise<string>;
}

export type PinOutcome =
  | { readonly changed: false; readonly reason: string }
  | {
      readonly changed: true;
      readonly change: PinChange;
      /** URL of the pull request, unless this was a dry run. */
      readonly url?: string;
    };

const COMMIT_SHA = /^[0-9a-f]{40}$/;
/** GitHub `owner/name`. The value ends up in messages, so nothing else passes. */
const REPOSITORY = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;
const MAX_LENGTH = 100;

/** Checks the form of a notice. Says nothing about whether it is true. */
export function parseNotice(input: {
  readonly repository?: unknown;
  readonly version?: unknown;
  readonly commit?: unknown;
}): ReleaseNotice {
  const { repository, version, commit } = input;

  // A refused value is not repeated: it is untrusted and ends up in logs.
  if (
    typeof repository !== "string" ||
    repository.length > MAX_LENGTH ||
    !REPOSITORY.test(repository)
  ) {
    throw new PinError("The repository must be a GitHub owner/name such as knotum/sheetsmith.");
  }
  if (typeof version !== "string" || version.length > MAX_LENGTH || !isVersion(version)) {
    throw new PinError(
      'The version must be a semantic version such as 0.1.0, without a leading "v".',
    );
  }
  if (typeof commit !== "string" || !COMMIT_SHA.test(commit)) {
    throw new PinError("The commit must be a full commit SHA in lowercase.");
  }
  return { repository, version, commit };
}

/** Branch of the one pin pull request that a product can have open. */
export function pinBranch(product: string): string {
  return `pin-${product}`;
}

/**
 * Returns the pin file with the product pinned to the release. Changes
 * nothing else: other products keep their place and their values.
 */
export function updatePinFile(text: string, notice: ReleaseNotice): string {
  const data = JSON.parse(text) as { products: Record<string, unknown>[] };
  const products = data.products.map((entry) =>
    entry.repository === notice.repository
      ? { repository: notice.repository, commit: notice.commit, version: notice.version }
      : entry,
  );
  return `${JSON.stringify({ ...data, products }, null, 2)}\n`;
}

function readPins(text: string, where: string): readonly ProductPin[] {
  const result = parsePins(text);
  if (!result.ok) {
    throw new PinError(
      `${PINS_PATH} ${where} is invalid: ${result.diagnostics.map((d) => d.message).join(" ")}`,
    );
  }
  return result.pins;
}

/**
 * Orders the release against a pin: positive when the release is newer,
 * zero when the pin already names it and negative when it is older.
 * Without a pinned version, any release is newer.
 */
function compareWithPin(notice: ReleaseNotice, pin: ProductPin, where: string): number {
  if (pin.version === undefined) return 1;

  const order = compareVersions(notice.version, pin.version);
  if (order === 0 && pin.commit !== notice.commit) {
    throw new PinError(
      `Version ${notice.version} of ${notice.repository} is ${where} with commit ${pin.commit}, and the notice names ${notice.commit}. A release tag has moved.`,
    );
  }
  return order;
}

function pullRequestBody(notice: ReleaseNotice, previous: ProductPin): string {
  const repository = `https://github.com/${notice.repository}`;
  const before =
    previous.version === undefined
      ? `commit \`${previous.commit}\`, which had no released version`
      : `version ${previous.version}, commit \`${previous.commit}\``;

  return [
    "## What Changed",
    "",
    `- \`${PINS_PATH}\` pins ${notice.repository} at release [${notice.version}](${repository}/releases/tag/v${notice.version}), commit \`${notice.commit}\`.`,
    `- Before: ${before}.`,
    `- [Changes in the product repository](${repository}/compare/${previous.commit}...${notice.commit})`,
    "",
    "## Testing",
    "",
    `- The pin workflow asked GitHub: the tag \`v${notice.version}\` of ${notice.repository} points at this commit, and the commit is on the default branch.`,
    "- The checks on this pull request build the site with the new pin. An error in the product documentation fails them.",
    "",
    "## Review",
    "",
    "`Review: evidence`",
    "",
    "Merging publishes this release with the next deployment.",
    "To return to the previous documentation, revert this pull request.",
    "",
  ].join("\n");
}

/**
 * Handles one release notice: verifies it, decides whether the pin changes
 * and, if so, opens or updates the product's pin pull request.
 *
 * Throws a `PinError` for a notice that must not be acted on. Resolves
 * with `changed: false` for a release that is pinned already or older.
 */
export async function pinRelease(
  input: Parameters<typeof parseNotice>[0],
  ports: { readonly product: ProductRepository; readonly site: SiteRepository },
  options: { readonly dryRun?: boolean } = {},
): Promise<PinOutcome> {
  const notice = parseNotice(input);

  const base = await ports.site.base();
  const pinned = readPins(base.pins, "on the default branch").find(
    (pin) => pin.repository === notice.repository,
  );
  if (!pinned) {
    throw new PinError(
      `${notice.repository} is not a product in ${PINS_PATH}. Add it there in a reviewed change first.`,
    );
  }

  // The notice is a claim. GitHub says what the tag points at.
  const tagged = await ports.product.releaseCommit(pinned.repository, notice.version);
  if (tagged === undefined) {
    throw new PinError(`${pinned.repository} has no tag v${notice.version}.`);
  }
  if (tagged !== notice.commit) {
    throw new PinError(
      `The tag v${notice.version} of ${pinned.repository} points at ${tagged}, not at ${notice.commit}.`,
    );
  }
  if (!(await ports.product.onDefaultBranch(pinned.repository, notice.commit))) {
    throw new PinError(
      `Commit ${notice.commit} is not on the default branch of ${pinned.repository}.`,
    );
  }

  const order = compareWithPin(notice, pinned, "pinned");
  if (order === 0) {
    return { changed: false, reason: `Version ${notice.version} of ${pinned.repository} is pinned already.` };
  }
  if (order < 0) {
    return {
      changed: false,
      reason: `Version ${notice.version} of ${pinned.repository} is older than the pinned version ${pinned.version}.`,
    };
  }

  const branch = pinBranch(pinned.product);
  const open = options.dryRun ? undefined : await ports.site.openPullRequest(branch);
  if (open?.pins !== undefined) {
    const result = parsePins(open.pins);
    const proposed = result.ok
      ? result.pins.find((pin) => pin.repository === notice.repository)
      : undefined;
    // A pull request with an unreadable pin is replaced.
    if (proposed && compareWithPin(notice, proposed, `proposed in ${open.url}`) <= 0) {
      return {
        changed: false,
        reason: `${open.url} already proposes version ${proposed.version} of ${pinned.repository}.`,
      };
    }
  }

  const pins = updatePinFile(base.pins, notice);
  readPins(pins, "after the update");
  const change: PinChange = {
    branch,
    base: base.commit,
    pins,
    title: `chore: pin ${pinned.product} ${notice.version}`,
    body: pullRequestBody(notice, pinned),
    ...(open ? { pullRequest: open.number } : {}),
  };

  if (options.dryRun) return { changed: true, change };
  return { changed: true, change, url: await ports.site.publish(change) };
}
