import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { formatDiagnostic, singleLine, type Diagnostic } from "./diagnostics.ts";
import { GitSnapshot, githubRepositoryOf, workTreeProblem } from "./git-snapshot.ts";
import { ambiguousLabels, generateSite, writeSite } from "./generate.ts";
import { importProducts, type ImportResult } from "./import.ts";
import { validateRelease, type ValidatedRelease, type ValidationResult } from "./importer.ts";
import { productSlugFromRepository } from "./navigation.ts";
import { SITE_NAME, SITE_ORIGIN } from "./site-url.ts";
import type { RepositorySnapshot } from "./snapshot.ts";

const USAGE = `Usage: pnpm product-docs <command> [options]

Commands:
  import                 Fetch every product pinned in product-docs.json,
                         validate its documentation and generate the pages,
                         navigation, exports and assets of the site. The
                         build runs this first.
  validate <repository>  Validate the documentation of a local Git repository
                         at one commit. It reads committed files only.

Options for import:
  --source <owner/name>=<path>  Fetch this product from a local clone instead
                                of github.com, for commits that were never
                                pushed. Repeatable. The environment variable
                                PRODUCT_DOCS_SOURCES takes the same pairs,
                                separated by commas.
  --check                       Validate only and write nothing.

Options for validate:
  --commit <rev>             Commit to validate (default: HEAD).
  --repository <owner/name>  GitHub repository (default: the origin remote).

Options for both:
  --json                     Print a machine-readable report.
  -h, --help                 Show this help.

Exit status: 0 valid, 1 invalid documentation, 2 usage or environment error.
`;

export interface CliIo {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  /** Directory that relative paths are resolved against. */
  readonly cwd: string;
  /** Root of the documentation site, which holds the pin file. */
  readonly root: string;
  /** Value of PRODUCT_DOCS_SOURCES, if set. */
  readonly sources?: string;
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
    if (args.command === "import") {
      const sources = readSources(
        [...(io.sources ? io.sources.split(",") : []), ...args.sources],
        io.cwd,
      );
      let result = await importProducts({ root: io.root, sources });
      let written: number | undefined;

      if (result.ok) {
        const site = generateSite(result.products, {
          name: SITE_NAME,
          origin: SITE_ORIGIN,
        });
        if (!site.ok) {
          const pinOf = new Map(result.products.map(({ pin, release }) => [release, pin]));
          result = {
            ok: false,
            findings: [
              ...result.findings,
              ...site.findings.map(({ release, diagnostics }) => ({
                pin: pinOf.get(release),
                diagnostics,
              })),
            ],
          };
        } else if (!args.check) {
          await writeSite(site.files, io.root);
          written = site.files.size;
        }
      }

      io.stdout(
        args.json
          ? `${JSON.stringify(importJsonReport(result), null, 2)}\n`
          : importTextReport(result) +
              (written === undefined ? "" : `Generated ${plural(written, "file")}.\n`),
      );
      return result.ok ? 0 : 1;
    }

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
    let result = await validateRelease(snapshot, { repository });
    if (result.ok) {
      // What the import checks across pages, so a valid commit also imports.
      const labels = ambiguousLabels([result.release], SITE_ORIGIN).flatMap(
        ({ diagnostics }) => diagnostics,
      );
      if (labels.length > 0) {
        result = { ok: false, diagnostics: [...result.diagnostics, ...labels] };
      }
    }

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
      source: { type: "string", multiple: true, default: [] },
      check: { type: "boolean", default: false },
      json: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  if (values.help) {
    return { help: true } as const;
  }

  const [command, repositoryPath, ...rest] = positionals;

  if (command === "import") {
    if (repositoryPath !== undefined) {
      throw new UsageError(`Unexpected arguments: ${[repositoryPath, ...rest].join(" ")}`);
    }
    if (values.commit !== undefined || values.repository !== undefined) {
      throw new UsageError("--commit and --repository belong to the validate command.");
    }
    return {
      help: false,
      command: "import",
      sources: values.source,
      check: values.check,
      json: values.json,
    } as const;
  }

  if (command !== "validate") {
    throw new UsageError(
      command ? `Unknown command "${command}".` : "Missing command.",
    );
  }
  if (!repositoryPath) throw new UsageError("Missing repository directory.");
  if (rest.length > 0) {
    throw new UsageError(`Unexpected arguments: ${rest.join(" ")}`);
  }
  if (values.source.length > 0 || values.check) {
    throw new UsageError("--source and --check belong to the import command.");
  }

  return {
    help: false,
    command: "validate",
    repositoryPath,
    commit: values.commit,
    repository: values.repository,
    json: values.json,
  } as const;
}

/** Reads `owner/name=path` pairs. Relative paths start at `cwd`. */
function readSources(pairs: readonly string[], cwd: string): Map<string, string> {
  const sources = new Map<string, string>();

  for (const pair of pairs.map((text) => text.trim()).filter(Boolean)) {
    const separator = pair.indexOf("=");
    const repository = pair.slice(0, separator);
    const location = pair.slice(separator + 1);
    if (separator < 1 || !location) {
      throw new UsageError(
        `${JSON.stringify(pair)} is not a source. Write <owner/name>=<path>.`,
      );
    }
    sources.set(repository, location.includes("://") ? location : resolve(cwd, location));
  }

  return sources;
}

function publicationPaths({ product, de }: ValidatedRelease): string {
  return de ? `/${product} and /de/${product}` : `/${product}`;
}

/** Formats the findings of an import by product, with a summary. */
export function importTextReport(result: ImportResult): string {
  const lines: string[] = [];
  let errors = 0;
  let warnings = 0;

  for (const { pin, diagnostics } of result.findings) {
    if (pin) lines.push(`${pin.repository} at ${pin.commit.slice(0, 12)}:`);
    for (const diagnostic of diagnostics) {
      lines.push(`${pin ? "  " : ""}${formatDiagnostic(diagnostic)}`);
      if (diagnostic.severity === "error") errors += 1;
      else warnings += 1;
    }
    lines.push("");
  }

  if (!result.ok) {
    lines.push(
      `Import failed: ${plural(errors, "error")}, ${plural(warnings, "warning")}. Nothing is published.`,
    );
    return `${lines.join("\n")}\n`;
  }

  for (const { pin, release } of result.products) {
    const version = pin.version ? ` (version ${pin.version})` : "";
    lines.push(
      `Imported ${pin.repository} at ${pin.commit.slice(0, 12)}${version}: ${plural(release.pages.length, "page")} and ${plural(release.assets.length, "asset")} under ${publicationPaths(release)}.`,
    );
  }
  if (result.products.length === 0) lines.push("No products are pinned.");

  return `${lines.join("\n")}\n`;
}

function importJsonReport(result: ImportResult) {
  return {
    ok: result.ok,
    products: result.ok
      ? result.products.map(({ pin, release }) => ({
          repository: pin.repository,
          commit: pin.commit,
          ...(pin.version ? { version: pin.version } : {}),
          product: release.product,
          pages: release.pages.map(({ url, title, sourcePath }) => ({ url, title, sourcePath })),
          assets: release.assets.map(({ url, sourcePath, mediaType }) => ({
            url,
            sourcePath,
            mediaType,
          })),
        }))
      : [],
    findings: result.findings.map(({ pin, diagnostics }) => ({
      ...(pin ? { repository: pin.repository, commit: pin.commit } : {}),
      diagnostics,
    })),
  };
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
    `Valid: ${where} publishes ${plural(release.pages.length, "page")} and ${plural(release.assets.length, "asset")} under ${publicationPaths(release)}.`,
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
    root: fileURLToPath(new URL("../../../", import.meta.url)),
    sources: process.env.PRODUCT_DOCS_SOURCES,
  });
}
