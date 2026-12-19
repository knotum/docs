import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { appUrl } from "../site-url.ts";
import {
  formatDiagnostic,
  type Diagnostic,
} from "./diagnostics.ts";
import { DirectorySnapshot } from "./directory-snapshot.ts";
import {
  GitSnapshot,
  githubRepositoryOf,
  isWorkTreeRoot,
  listWorkTreeFiles,
  resolveCommit,
} from "./git-snapshot.ts";
import { validateRelease, type ValidationResult } from "./importer.ts";
import type { RepositorySnapshot } from "./snapshot.ts";
import {
  buildStagedRelease,
  normalizeOrigin,
  writeStagedRelease,
  type StageResult,
} from "./stage.ts";

export const DEFAULT_STAGING_DIRECTORY = ".product-docs/staging";

const USAGE = `Usage: pnpm product-docs <validate|stage> <repository> [options]

Validates the product documentation of a local repository at one commit.
"stage" also writes the release to a staging directory. Nothing is activated
or published.

Options:
  --commit <rev>             Commit to import (default: HEAD).
  --repository <owner/name>  GitHub repository (default: the origin remote).
  --working-tree             Read files from disk instead of the commit. The
                             release is attributed to --commit and staged as
                             a preview in <commit>.working-tree.
  --out <dir>                Staging root for "stage"
                             (default: ${DEFAULT_STAGING_DIRECTORY}).
  --origin <url>             Public origin for absolute links in exports
                             (default: ${appUrl}).
  --json                     Print a machine-readable report.
  -h, --help                 Show this help.

Exit status: 0 valid, 1 invalid documentation, 2 usage or environment error.
`;

export interface CliIo {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  /** Directory that relative paths are resolved against. */
  readonly cwd: string;
}

class UsageError extends Error {}

export async function main(argv: readonly string[], io: CliIo): Promise<number> {
  let args: ReturnType<typeof parseCli>;
  try {
    args = parseCli(argv);
  } catch (cause) {
    io.stderr(`${message(cause)}\n\n${USAGE}`);
    return 2;
  }

  if (args.help) {
    io.stdout(USAGE);
    return 0;
  }

  try {
    const directory = resolve(io.cwd, args.repositoryPath);
    const repository =
      args.repository ?? (await githubRepositoryOf(directory));
    if (!repository) {
      throw new UsageError(
        `Cannot derive the GitHub repository of ${directory}. Pass --repository <owner/name>.`,
      );
    }

    const origin = normalizeOrigin(args.origin);
    const snapshot = await openSnapshot(directory, args);
    const result = await validateRelease(snapshot, { repository });

    let staged: StageResult | undefined;
    if (result.ok && args.command === "stage") {
      staged = await writeStagedRelease(
        buildStagedRelease(result.release, { origin }),
        resolve(io.cwd, args.out),
      );
    }

    io.stdout(
      args.json
        ? `${JSON.stringify(jsonReport(repository, snapshot, result, staged), null, 2)}\n`
        : textReport(repository, snapshot, result, staged, args.command),
    );
    return result.ok ? 0 : 1;
  } catch (cause) {
    io.stderr(`${message(cause)}\n`);
    return 2;
  }
}

function parseCli(argv: readonly string[]) {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    strict: true,
    options: {
      commit: { type: "string" },
      repository: { type: "string" },
      "working-tree": { type: "boolean", default: false },
      out: { type: "string", default: DEFAULT_STAGING_DIRECTORY },
      origin: { type: "string", default: appUrl },
      json: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  if (values.help) {
    return { help: true } as const;
  }

  const [command, repositoryPath, ...rest] = positionals;
  if (command !== "validate" && command !== "stage") {
    throw new UsageError(
      command ? `Unknown command "${command}".` : "Missing command.",
    );
  }
  if (!repositoryPath) throw new UsageError("Missing repository directory.");
  if (rest.length > 0) {
    throw new UsageError(`Unexpected arguments: ${rest.join(" ")}`);
  }

  return {
    help: false,
    command,
    repositoryPath,
    commit: values.commit,
    repository: values.repository,
    workingTree: values["working-tree"],
    out: values.out,
    origin: values.origin,
    json: values.json,
  } as const;
}

async function openSnapshot(
  directory: string,
  args: { readonly commit?: string; readonly workingTree: boolean },
): Promise<RepositorySnapshot> {
  const gitRoot = await isWorkTreeRoot(directory);

  if (!args.workingTree) {
    if (!gitRoot) {
      throw new UsageError(
        `${directory} is not the top level of a Git repository. Use --working-tree with --commit <sha> to read plain directories.`,
      );
    }
    return GitSnapshot.open(directory, args.commit ?? "HEAD");
  }

  if (gitRoot) {
    return DirectorySnapshot.open(directory, {
      commit: await resolveCommit(directory, args.commit ?? "HEAD"),
      paths: await listWorkTreeFiles(directory),
    });
  }

  if (!args.commit) {
    throw new UsageError(
      `${directory} is not a Git repository. Pass --commit <full sha> to attribute the files to a commit.`,
    );
  }
  return DirectorySnapshot.open(directory, { commit: args.commit });
}

function textReport(
  repository: string,
  snapshot: RepositorySnapshot,
  result: ValidationResult,
  staged: StageResult | undefined,
  command: "validate" | "stage",
): string {
  const lines = result.diagnostics.map(formatDiagnostic);
  const where = `${repository} at ${snapshot.commit.slice(0, 12)} (${snapshot.source})`;

  if (!result.ok) {
    lines.push(
      "",
      `Invalid: ${where}: ${count(result.diagnostics, "error")}, ${count(result.diagnostics, "warning")}.${command === "stage" ? " Nothing was staged." : ""}`,
    );
    return `${lines.join("\n")}\n`;
  }

  const { release } = result;
  if (lines.length > 0) lines.push("");
  lines.push(
    `Valid: ${where} publishes ${plural(release.pages.length, "page")} and ${plural(release.assets.length, "asset")} under /${release.product}.`,
    ...release.pages.map(
      (page) => `  ${page.url}  ${page.title}  (${page.sourcePath})`,
    ),
    ...release.assets.map((asset) => `  ${asset.url}  (${asset.mediaType})`),
  );
  if (staged) lines.push(`Staged (${staged.status}): ${staged.directory}`);

  return `${lines.join("\n")}\n`;
}

function jsonReport(
  repository: string,
  snapshot: RepositorySnapshot,
  result: ValidationResult,
  staged: StageResult | undefined,
) {
  return {
    ok: result.ok,
    repository,
    commit: snapshot.commit,
    snapshot: snapshot.source,
    ...(result.ok
      ? {
          product: result.release.product,
          pages: result.release.pages.map(({ url, title, sourcePath }) => ({
            url,
            title,
            sourcePath,
          })),
          assets: result.release.assets.map(({ url, sourcePath, mediaType }) => ({
            url,
            sourcePath,
            mediaType,
          })),
        }
      : {}),
    diagnostics: result.diagnostics,
    ...(staged ? { staged } : {}),
  };
}

function count(diagnostics: readonly Diagnostic[], severity: Diagnostic["severity"]): string {
  return plural(diagnostics.filter((d) => d.severity === severity).length, severity);
}

function plural(amount: number, noun: string): string {
  return `${amount} ${noun}${amount === 1 ? "" : "s"}`;
}

function message(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

const invokedPath = process.argv[1];
if (invokedPath && import.meta.url === pathToFileURL(resolve(invokedPath)).href) {
  process.exitCode = await main(process.argv.slice(2), {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
    // pnpm runs scripts in the package directory and records the caller's.
    cwd: process.env.INIT_CWD ?? process.cwd(),
  });
}
