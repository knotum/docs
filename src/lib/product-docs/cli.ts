import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { formatDiagnostic, singleLine, type Diagnostic } from "./diagnostics.ts";
import { GitSnapshot, githubRepositoryOf, workTreeProblem } from "./git-snapshot.ts";
import { validateRelease, type ValidationResult } from "./importer.ts";
import { productSlugFromRepository } from "./navigation.ts";
import type { RepositorySnapshot } from "./snapshot.ts";

const USAGE = `Usage: pnpm product-docs validate <repository> [options]

Validates the product documentation of a local Git repository at one commit.
It reads committed files only and writes nothing.

Options:
  --commit <rev>             Commit to validate (default: HEAD).
  --repository <owner/name>  GitHub repository (default: the origin remote).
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
    const problem = await workTreeProblem(directory);
    if (problem !== undefined) {
      throw new UsageError(
        `${directory} is not the top level of a Git repository: ${problem}`,
      );
    }

    const repository = args.repository ?? (await githubRepositoryOf(directory));
    if (!repository) {
      throw new UsageError(
        `Cannot derive the GitHub repository of ${directory}. Pass --repository <owner/name>.`,
      );
    }
    if (!productSlugFromRepository(repository)) {
      throw new UsageError(
        `${JSON.stringify(repository)} is not a GitHub owner/name whose name can serve as a URL prefix.`,
      );
    }

    const snapshot = await GitSnapshot.open(directory, args.commit ?? "HEAD");
    const result = await validateRelease(snapshot, { repository });

    io.stdout(
      args.json
        ? `${JSON.stringify(jsonReport(repository, snapshot, result), null, 2)}\n`
        : textReport(repository, snapshot, result),
    );
    return result.ok ? 0 : 1;
  } catch (cause) {
    io.stderr(`${singleLine(message(cause))}\n`);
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
      json: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  if (values.help) {
    return { help: true } as const;
  }

  const [command, repositoryPath, ...rest] = positionals;
  if (command !== "validate") {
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
    repositoryPath,
    commit: values.commit,
    repository: values.repository,
    json: values.json,
  } as const;
}

/** Formats findings and a summary line for people. */
export function textReport(
  repository: string,
  snapshot: Pick<RepositorySnapshot, "commit">,
  result: ValidationResult,
): string {
  const lines = result.diagnostics.map(formatDiagnostic);
  const where = `${repository} at ${snapshot.commit.slice(0, 12)}`;

  if (!result.ok) {
    lines.push(
      "",
      `Invalid: ${where}: ${count(result.diagnostics, "error")}, ${count(result.diagnostics, "warning")}.`,
    );
    return `${lines.join("\n")}\n`;
  }

  const { release } = result;
  if (lines.length > 0) lines.push("");
  lines.push(
    `Valid: ${where} publishes ${plural(release.pages.length, "page")} and ${plural(release.assets.length, "asset")} under /${release.product}.`,
    ...release.pages.map(
      // Titles come from the product and must not reach a terminal raw.
      (page) =>
        singleLine(`  ${page.url}  ${page.title}  (${page.sourcePath})`),
    ),
    ...release.assets.map((asset) => `  ${asset.url}  (${asset.mediaType})`),
  );

  return `${lines.join("\n")}\n`;
}

function jsonReport(
  repository: string,
  snapshot: RepositorySnapshot,
  result: ValidationResult,
) {
  return {
    ok: result.ok,
    repository,
    commit: snapshot.commit,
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

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2), {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
    // pnpm runs scripts in the package directory and records the caller's.
    cwd: process.env.INIT_CWD ?? process.cwd(),
  });
}
