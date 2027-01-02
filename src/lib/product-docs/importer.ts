import {
  DEFAULT_ASSET_POLICY,
  validateAssets,
  type AssetPolicy,
  type AssetReference,
  type PublishedAsset,
} from "./assets.ts";
import {
  error,
  hasErrors,
  sortDiagnostics,
  type Diagnostic,
} from "./diagnostics.ts";
import {
  resolvePageLinks,
  type ListedPage,
  type ResolvedLink,
} from "./links.ts";
import { parseManifest, type GermanNavigation } from "./manifest.ts";
import {
  analyzePage,
  headingIds,
  type PageAnalysis,
  type PageHeading,
} from "./markdown.ts";
import {
  planPublication,
  productSlugFromRepository,
  type NavigationNode,
} from "./navigation.ts";
import { MANIFEST_PATH } from "./policy.ts";
import type { FileIndex, RepositorySnapshot } from "./snapshot.ts";

/** Upper bound for a single Markdown file the importer reads. */
export const MAX_MARKDOWN_BYTES = 1024 * 1024;

const COMMIT_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

export interface ValidateOptions {
  /** GitHub `owner/name`; the name becomes the product URL prefix. */
  readonly repository: string;
  readonly assetPolicy?: AssetPolicy;
}

export interface ValidatedPage {
  readonly sourcePath: string;
  readonly publicPath: string;
  readonly url: string;
  /** Text of the opening H1. */
  readonly title: string;
  /** Sidebar label: the manifest override or the title. */
  readonly navigationTitle: string;
  readonly headings: readonly PageHeading[];
  /** Page source as analysed, without a byte order mark. */
  readonly source: string;
  readonly links: readonly ResolvedLink[];
}

/** Everything needed to publish one release; holds no file system state. */
export interface ValidatedRelease {
  readonly product: string;
  readonly repository: string;
  readonly commit: string;
  readonly title: string;
  readonly description: string;
  readonly de?: GermanNavigation;
  /** Pages in manifest order. */
  readonly pages: readonly ValidatedPage[];
  readonly navigation: readonly NavigationNode[];
  readonly assets: readonly PublishedAsset[];
}

export type ValidationResult =
  | {
      readonly ok: true;
      readonly release: ValidatedRelease;
      /** Warnings only. */
      readonly diagnostics: readonly Diagnostic[];
    }
  | { readonly ok: false; readonly diagnostics: readonly Diagnostic[] };

/**
 * Validates the product documentation of a repository snapshot against the
 * publication rules. Reads only through the snapshot and writes nothing, so
 * a build can run it before it generates any output. Collects every finding
 * it can instead of stopping at the first.
 */
export async function validateRelease(
  snapshot: RepositorySnapshot,
  options: ValidateOptions,
): Promise<ValidationResult> {
  const fail = (diagnostics: readonly Diagnostic[]): ValidationResult => ({
    ok: false,
    diagnostics: sortDiagnostics(diagnostics),
  });

  const product = productSlugFromRepository(options.repository);
  if (!product) {
    return fail([
      error(
        "release/invalid-repository",
        `"${options.repository}" is not a GitHub owner/name whose name can serve as a URL prefix (lowercase letters, digits and hyphens).`,
      ),
    ]);
  }

  if (!COMMIT_SHA.test(snapshot.commit)) {
    return fail([
      error(
        "release/invalid-commit",
        `"${snapshot.commit}" is not a full commit SHA. Releases are imported at an exact commit.`,
      ),
    ]);
  }

  const files = await snapshot.listFiles();
  const manifestText = await readText(snapshot, files, MANIFEST_PATH, "manifest");
  if ("problem" in manifestText) {
    return fail([
      error(manifestText.problem, manifestText.message, { file: MANIFEST_PATH }),
    ]);
  }

  let planned: ReturnType<typeof planPublication>;
  try {
    const parsed = parseManifest(manifestText.text);
    if (!parsed.ok) return fail(parsed.diagnostics);
    planned = planPublication(parsed.manifest, product, files);
  } catch (cause) {
    return fail([
      error("manifest/unparsable", `The manifest cannot be processed: ${reason(cause)}`, {
        file: MANIFEST_PATH,
      }),
    ]);
  }
  if (!planned.ok) return fail(planned.diagnostics);
  const { plan } = planned;

  const diagnostics: Diagnostic[] = [];
  const analyses = new Map<string, PageAnalysis>();

  for (const page of plan.pages) {
    const text = await readText(snapshot, files, page.sourcePath, "page");
    if ("problem" in text) {
      diagnostics.push(
        error(text.problem, text.message, { file: page.sourcePath }),
      );
      continue;
    }

    try {
      const analysis = analyzePage(text.text, page.sourcePath);
      analyses.set(page.sourcePath, analysis);
      diagnostics.push(...analysis.diagnostics);
    } catch (cause) {
      // Very deep nesting exhausts the parser's stack.
      diagnostics.push(
        error("page/unparsable", `The page cannot be parsed: ${reason(cause)}`, {
          file: page.sourcePath,
        }),
      );
    }
  }

  const listed = new Map<string, ListedPage>(
    plan.pages.map((page) => [
      page.sourcePath,
      {
        url: page.url,
        anchors: anchorsOf(analyses.get(page.sourcePath)),
      },
    ]),
  );

  const anchorCache = new Map<string, Promise<ReadonlySet<string>>>();
  const markdownAnchors = (path: string) => {
    let anchors = anchorCache.get(path);
    if (!anchors) {
      anchors = readText(snapshot, files, path, "file").then((result) => {
        if ("problem" in result) throw new Error(result.message);
        return headingIds(result.text);
      });
      anchorCache.set(path, anchors);
    }
    return anchors;
  };

  const pages: ValidatedPage[] = [];
  const assetReferences: AssetReference[] = [];

  for (const page of plan.pages) {
    const analysis = analyses.get(page.sourcePath);
    if (!analysis) continue;

    const resolved = await resolvePageLinks(page.sourcePath, analysis.links, {
      repository: options.repository,
      commit: snapshot.commit,
      files,
      pages: listed,
      markdownAnchors,
    });
    diagnostics.push(...resolved.diagnostics);

    for (const link of resolved.links) {
      if (link.target.kind === "asset") {
        assetReferences.push({
          sourcePath: link.target.sourcePath,
          uses: link.occurrence.uses,
          file: page.sourcePath,
          line: link.occurrence.line,
          column: link.occurrence.column,
        });
      }
    }

    if (analysis.title !== undefined) {
      pages.push({
        sourcePath: page.sourcePath,
        publicPath: page.publicPath,
        url: page.url,
        title: analysis.title,
        navigationTitle: page.label ?? analysis.title,
        headings: analysis.headings,
        source: analysis.source,
        links: resolved.links,
      });
    }
  }

  const assets = await validateAssets(
    assetReferences,
    product,
    snapshot,
    files,
    options.assetPolicy ?? DEFAULT_ASSET_POLICY,
  );
  diagnostics.push(...assets.diagnostics);

  if (hasErrors(diagnostics)) return fail(diagnostics);

  return {
    ok: true,
    diagnostics: sortDiagnostics(diagnostics),
    release: {
      product,
      repository: options.repository,
      commit: snapshot.commit,
      title: plan.title,
      description: plan.description,
      ...(plan.de && { de: plan.de }),
      pages,
      navigation: plan.navigation,
      assets: assets.assets,
    },
  };
}

function anchorsOf(
  analysis: PageAnalysis | undefined,
): ReadonlySet<string> | undefined {
  return analysis && new Set(analysis.headings.map((heading) => heading.id));
}

function reason(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

type TextResult =
  | { readonly text: string }
  | { readonly problem: string; readonly message: string };

/**
 * Reads a UTF-8 Markdown or JSON file within the size limit. Problem codes
 * start with `prefix`, such as `page/invalid-encoding`.
 */
async function readText(
  snapshot: RepositorySnapshot,
  files: FileIndex,
  path: string,
  prefix: "manifest" | "page" | "file",
): Promise<TextResult> {
  const entry = files.get(path);

  if (!entry) {
    return { problem: `${prefix}/missing`, message: `${path} does not exist.` };
  }
  if (entry.kind !== "file") {
    return {
      problem: `${prefix}/not-regular-file`,
      message: `${path} is a ${entry.kind}, not a regular file.`,
    };
  }
  if (entry.size > MAX_MARKDOWN_BYTES) {
    return {
      problem: `${prefix}/too-large`,
      message: `${path} is larger than ${MAX_MARKDOWN_BYTES} bytes.`,
    };
  }

  let bytes: Uint8Array;
  try {
    bytes = await snapshot.readFile(path);
  } catch {
    return { problem: `${prefix}/unreadable`, message: `${path} cannot be read.` };
  }
  // The listing is not trusted for the limit itself.
  if (bytes.byteLength > MAX_MARKDOWN_BYTES) {
    return {
      problem: `${prefix}/too-large`,
      message: `${path} is larger than ${MAX_MARKDOWN_BYTES} bytes.`,
    };
  }

  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
  } catch {
    return {
      problem: `${prefix}/invalid-encoding`,
      message: `${path} is not valid UTF-8.`,
    };
  }
}
