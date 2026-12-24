#!/usr/bin/env node
import { appendFile, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { singleLine } from "./diagnostics.ts";
import { GitHubProduct, GitHubSite } from "./pin-github.ts";
import {
  PinError,
  pinRelease,
  type ProductRepository,
  type SiteRepository,
} from "./pin-release.ts";
import { PINS_PATH } from "./pins.ts";

const USAGE = `Usage: node src/lib/product-docs/pin-cli.ts [options]

Pins a released product version: verifies the release at GitHub and opens
or updates the product's pin pull request in the documentation repository.

Options:
  --repository <owner/name>  Product repository, default RELEASE_REPOSITORY
  --version <version>        Released version without "v", default RELEASE_VERSION
  --commit <sha>             Commit of the release tag, default RELEASE_COMMIT
  --dry-run                  Verify and print the change. Reads the local pin
                             file, ignores open pull requests and changes
                             nothing on GitHub.
  -h, --help                 Show this help

Without --dry-run it needs the GitHub CLI with a token in GH_TOKEN and the
documentation repository in GITHUB_REPOSITORY.

Exit status: 0 pinned or nothing to do, 1 the release is refused, 2 usage
error or a failed request to GitHub.
`;

export interface PinIo {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  /** Environment variables that name the release and the site repository. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Directory with the local pin file, for a dry run. */
  readonly root: string;
  /** Replaces the access to GitHub. Tests pass their own. */
  readonly ports?: (dryRun: boolean) => {
    readonly product: ProductRepository;
    readonly site: SiteRepository;
  };
}

/** The local pin file as the base of a dry run. */
function localSite(root: string): SiteRepository {
  return {
    base: async () => ({
      commit: "the local pin file",
      pins: await readFile(join(root, PINS_PATH), "utf8"),
    }),
    openPullRequest: async () => undefined,
    publish: async () => {
      throw new Error("A dry run publishes nothing.");
    },
  };
}

export async function main(argv: readonly string[], io: PinIo): Promise<number> {
  let values: { repository?: string; version?: string; commit?: string; "dry-run"?: boolean; help?: boolean };
  try {
    ({ values } = parseArgs({
      args: [...argv],
      options: {
        repository: { type: "string" },
        version: { type: "string" },
        commit: { type: "string" },
        "dry-run": { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
      allowPositionals: false,
    }));
  } catch (cause) {
    io.stderr(`error: ${singleLine(cause instanceof Error ? cause.message : String(cause))}\n\n${USAGE}`);
    return 2;
  }
  if (values.help) {
    io.stdout(USAGE);
    return 0;
  }

  const dryRun = values["dry-run"] === true;
  const siteRepository = io.env.GITHUB_REPOSITORY;
  if (!dryRun && !io.ports && !siteRepository) {
    io.stderr("error: GITHUB_REPOSITORY must name the documentation repository.\n");
    return 2;
  }

  const work = await mkdtemp(join(tmpdir(), "product-docs-pin-"));
  try {
    const ports = io.ports?.(dryRun) ?? {
      product: new GitHubProduct({ workDirectory: work }),
      site: dryRun ? localSite(io.root) : new GitHubSite(siteRepository!),
    };
    const outcome = await pinRelease(
      {
        repository: values.repository ?? io.env.RELEASE_REPOSITORY,
        version: values.version ?? io.env.RELEASE_VERSION,
        commit: values.commit ?? io.env.RELEASE_COMMIT,
      },
      ports,
      { dryRun },
    );

    if (!outcome.changed) {
      io.stdout(`No change: ${outcome.reason}\n`);
    } else if (outcome.url === undefined) {
      io.stdout(
        `Dry run: would commit "${outcome.change.title}" to the branch ${outcome.change.branch} with this ${PINS_PATH}:\n\n${outcome.change.pins}`,
      );
    } else {
      const verb = outcome.change.pullRequest === undefined ? "Opened" : "Updated";
      io.stdout(`${verb} ${outcome.url}: ${outcome.change.title}\n`);
    }
    return 0;
  } catch (cause) {
    // Values of the notice are untrusted and end up in these messages.
    io.stderr(`error: ${singleLine(cause instanceof Error ? cause.message : String(cause))}\n`);
    return cause instanceof PinError ? 1 : 2;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const summary = process.env.GITHUB_STEP_SUMMARY;
  const report = (text: string) => (summary ? appendFile(summary, `${text}\n`) : undefined);
  const pending: (Promise<void> | undefined)[] = [];

  process.exitCode = await main(process.argv.slice(2), {
    stdout: (text) => {
      process.stdout.write(text);
      pending.push(report(text));
    },
    stderr: (text) => {
      process.stderr.write(text);
      pending.push(report(text));
    },
    env: process.env,
    root: fileURLToPath(new URL("../../../", import.meta.url)),
  });
  await Promise.all(pending);
}
