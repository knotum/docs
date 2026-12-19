import { error, warning, type Diagnostic } from "./diagnostics.ts";
import type { LinkOccurrence } from "./markdown.ts";
import { ASSETS_DIRECTORY, PAGE_EXTENSION } from "./policy.ts";
import type { FileIndex } from "./snapshot.ts";

/** Where a link points after resolution at the release commit. */
export type LinkTarget =
  /** A listed page, addressed by its public URL. */
  | {
      readonly kind: "page";
      readonly sourcePath: string;
      readonly url: string;
      readonly fragment?: string;
    }
  /** A heading on the current page (`#formulas`). */
  | { readonly kind: "fragment"; readonly fragment: string }
  /** A file under the assets directory; the asset rules decide if it ships. */
  | { readonly kind: "asset"; readonly sourcePath: string }
  /** Any other file of the repository, linked on GitHub at the full SHA. */
  | { readonly kind: "repository"; readonly sourcePath: string; readonly url: string }
  /** An absolute URL that stays as written. */
  | { readonly kind: "external"; readonly url: string };

export interface ResolvedLink {
  readonly occurrence: LinkOccurrence;
  readonly target: LinkTarget;
}

export interface ListedPage {
  readonly url: string;
  /** Heading anchor ids of the page. */
  readonly anchors: ReadonlySet<string>;
}

export interface LinkContext {
  /** GitHub `owner/name` of the product repository. */
  readonly repository: string;
  /** Full SHA of the imported commit. */
  readonly commit: string;
  readonly files: FileIndex;
  /** Listed pages keyed by repository-relative source path. */
  readonly pages: ReadonlyMap<string, ListedPage>;
  /**
   * Heading anchor ids of a Markdown file that is not a listed page.
   * Rejects when the file cannot be read as Markdown.
   */
  readonly markdownAnchors: (path: string) => Promise<ReadonlySet<string>>;
}

export interface PageLinks {
  readonly links: readonly ResolvedLink[];
  readonly diagnostics: readonly Diagnostic[];
}

const SCHEME = /^([a-zA-Z][a-zA-Z0-9+.-]*):/;
const GITHUB_LINE_ANCHOR = /^L\d+(?:C\d+)?(?:-L\d+(?:C\d+)?)?$/;

/**
 * Resolves the links of one listed page against the repository at the
 * release commit, following the table in "Resolving links at the release
 * commit". Every unresolvable link becomes an error; nothing falls back to
 * a branch or to an unvalidated target.
 */
export async function resolvePageLinks(
  sourcePath: string,
  occurrences: readonly LinkOccurrence[],
  context: LinkContext,
): Promise<PageLinks> {
  const links: ResolvedLink[] = [];
  const diagnostics: Diagnostic[] = [];

  for (const occurrence of occurrences) {
    if (occurrence.uses.length === 0) {
      // Renders nothing, so it is neither checked, rewritten nor published.
      diagnostics.push(
        warning(
          "link/unused-definition",
          `The link definition for "${occurrence.url}" is never referenced, so it is not checked or published.`,
          { file: sourcePath, line: occurrence.line, column: occurrence.column },
        ),
      );
      continue;
    }

    const result = await resolveLink(sourcePath, occurrence, context);

    if ("problem" in result) {
      diagnostics.push(
        error(result.problem, result.message, {
          file: sourcePath,
          line: occurrence.line,
          column: occurrence.column,
        }),
      );
    } else {
      links.push({ occurrence, target: result.target });
    }
  }

  return { links, diagnostics };
}

type Resolution =
  | { readonly target: LinkTarget }
  | { readonly problem: string; readonly message: string };

async function resolveLink(
  sourcePath: string,
  occurrence: LinkOccurrence,
  context: LinkContext,
): Promise<Resolution> {
  const { url } = occurrence;
  const isImage = occurrence.uses.includes("image");
  const written = `"${url}"`;

  if (url.trim() === "") {
    return fail("link/empty-destination", "The link has no destination.");
  }

  if (url.startsWith("#")) {
    const current = context.pages.get(sourcePath);
    const fragment = decodeFragment(url.slice(1));
    if (fragment === undefined) {
      return fail("link/invalid-url", `${written} has an invalid percent-encoding.`);
    }
    if (isImage) {
      return fail("link/image-not-asset", imageMessage(written));
    }
    if (!current || !hasAnchor(current.anchors, fragment)) {
      return fail(
        "link/unresolved-anchor",
        `${written} does not match a heading on this page.${suggest(fragment, current?.anchors)}`,
      );
    }
    return { target: { kind: "fragment", fragment } };
  }

  const scheme = SCHEME.exec(url)?.[1]?.toLowerCase();
  if (scheme !== undefined) {
    return resolveAbsolute(url, scheme, isImage, occurrence.kind === "literal");
  }

  if (url.startsWith("//")) {
    return fail(
      "link/unsupported-scheme",
      `${written} is protocol-relative. Write the full https:// URL.`,
    );
  }

  if (url.startsWith("/") || url.startsWith("\\")) {
    return fail(
      "link/absolute-path",
      `${written} starts at the repository root. Write a path relative to this file.`,
    );
  }

  const hashIndex = url.indexOf("#");
  const pathPart = hashIndex === -1 ? url : url.slice(0, hashIndex);
  const rawFragment = hashIndex === -1 ? undefined : url.slice(hashIndex + 1);

  if (pathPart.includes("\\")) {
    return fail(
      "link/invalid-url",
      `${written} contains a backslash. Separate folders with "/".`,
    );
  }

  if (pathPart.includes("?")) {
    return fail(
      "link/query",
      `${written} has a query string, which repository files do not support.`,
    );
  }

  const fragment =
    rawFragment === undefined ? undefined : decodeFragment(rawFragment);
  const target = resolvePath(sourcePath, pathPart);
  if (target === undefined || (rawFragment !== undefined && fragment === undefined)) {
    return fail("link/invalid-url", `${written} has an invalid percent-encoding.`);
  }

  if (target.escapes) {
    return fail(
      "link/outside-repository",
      `${written} points outside the repository.`,
    );
  }

  const short = context.commit.slice(0, 7);
  const entry = context.files.get(target.path);

  if (target.directory || (!entry && context.files.isDirectory(target.path))) {
    return fail(
      "link/directory",
      `${written} resolves to the directory ${target.path || "/"}. Link to a file instead.`,
    );
  }

  if (!entry) {
    return fail(
      "link/missing-target",
      `${written} resolves to ${target.path}, which does not exist at commit ${short}.`,
    );
  }

  if (entry.kind === "submodule") {
    return fail(
      "link/missing-target",
      `${written} resolves to the submodule ${target.path}, which is not a file at commit ${short}.`,
    );
  }

  const page = context.pages.get(target.path);
  if (page) {
    if (isImage) return fail("link/image-not-asset", imageMessage(written));

    if (fragment !== undefined && !hasAnchor(page.anchors, fragment)) {
      return fail(
        "link/unresolved-anchor",
        `${written} does not match a heading in ${target.path}.${suggest(fragment, page.anchors)}`,
      );
    }

    return {
      target: {
        kind: "page",
        sourcePath: target.path,
        url: page.url,
        ...(fragment !== undefined ? { fragment } : {}),
      },
    };
  }

  if (target.path.startsWith(`${ASSETS_DIRECTORY}/`)) {
    if (fragment !== undefined) {
      return fail(
        "link/asset-fragment",
        `${written} adds a fragment to an asset. Fragments only work on pages and Markdown files.`,
      );
    }
    return { target: { kind: "asset", sourcePath: target.path } };
  }

  if (isImage) return fail("link/image-not-asset", imageMessage(written));

  if (fragment !== undefined) {
    const problem = await checkRepositoryFragment(
      target.path,
      fragment,
      entry.kind,
      context,
    );
    if (problem) return fail(problem.code, `${written} ${problem.message}`);
  }

  return {
    target: {
      kind: "repository",
      sourcePath: target.path,
      url: githubUrl(context.repository, context.commit, target.path, fragment),
    },
  };
}

function resolveAbsolute(
  url: string,
  scheme: string,
  isImage: boolean,
  literal: boolean,
): Resolution {
  const written = `"${url}"`;

  if (scheme === "http") {
    const text = url.replace(/^http:\/\//i, "");
    return fail(
      "link/insecure-url",
      literal
        ? `"${text}" becomes an http link automatically. Write https://${text} instead.`
        : `${written} uses http. Link to the https:// URL instead.`,
    );
  }

  if (scheme !== "https" && scheme !== "mailto") {
    return fail(
      "link/unsupported-scheme",
      `${written} uses the unsupported scheme "${scheme}:". Use https:// URLs or relative paths.`,
    );
  }

  if (isImage) {
    return fail(
      "link/external-image",
      `${written} is an external image. Store images under ${ASSETS_DIRECTORY}/; external assets are never fetched.`,
    );
  }

  // Browsers resolve `https:page.md` relative to the current page.
  if (!URL.canParse(url) || (scheme === "https" && !/^https:\/\/[^/]/i.test(url))) {
    return fail("link/invalid-url", `${written} is not a valid absolute URL.`);
  }

  return { target: { kind: "external", url } };
}

async function checkRepositoryFragment(
  path: string,
  fragment: string,
  kind: "file" | "symlink",
  context: LinkContext,
): Promise<{ code: string; message: string } | undefined> {
  if (!path.endsWith(PAGE_EXTENSION) || kind !== "file") {
    return GITHUB_LINE_ANCHOR.test(fragment)
      ? undefined
      : {
          code: "link/unverifiable-anchor",
          message: `adds the fragment "#${fragment}" to ${path}. Only Markdown headings and GitHub line anchors such as #L10 can be checked.`,
        };
  }

  let anchors: ReadonlySet<string>;
  try {
    anchors = await context.markdownAnchors(path);
  } catch {
    return {
      code: "link/unverifiable-anchor",
      message: `points into ${path}, which cannot be read as Markdown.`,
    };
  }

  return hasAnchor(anchors, fragment)
    ? undefined
    : {
        code: "link/unresolved-anchor",
        message: `does not match a heading in ${path}.${suggest(fragment, anchors)}`,
      };
}

interface ResolvedPath {
  readonly path: string;
  readonly escapes: boolean;
  /** The written path ended in `/` or named `.`/`..` last. */
  readonly directory: boolean;
}

/**
 * Resolves a percent-encoded relative path against the directory of
 * `sourcePath`. Returns `undefined` for invalid percent-encoding.
 */
function resolvePath(
  sourcePath: string,
  rawPath: string,
): ResolvedPath | undefined {
  const segments = sourcePath.split("/").slice(0, -1);
  const written = rawPath.split("/");
  let escapes = false;

  for (const raw of written) {
    const segment = decodeSegment(raw);
    if (segment === undefined) return undefined;

    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (segments.length === 0) escapes = true;
      else segments.pop();
      continue;
    }
    segments.push(segment);
  }

  const last = written.at(-1) ?? "";
  const directory =
    rawPath === "" || last === "" || last === "." || last === "..";

  return { path: segments.join("/"), escapes, directory };
}

function decodeSegment(raw: string): string | undefined {
  try {
    const segment = decodeURIComponent(raw);
    // An encoded separator would let one segment address another directory.
    return segment.includes("/") || segment.includes("\\") ? undefined : segment;
  } catch {
    return undefined;
  }
}

function decodeFragment(raw: string): string | undefined {
  try {
    return decodeURIComponent(raw);
  } catch {
    return undefined;
  }
}

/** Builds the GitHub file view of `path` at the exact commit. */
export function githubUrl(
  repository: string,
  commit: string,
  path: string,
  fragment?: string,
): string {
  const encodedPath = path.split("/").map(encodeUrlPart).join("/");
  const suffix = fragment === undefined ? "" : `#${encodeUrlPart(fragment)}`;
  return `https://github.com/${repository}/blob/${commit}/${encodedPath}${suffix}`;
}

/**
 * Percent-encodes characters that are unsafe in a URL path segment or
 * fragment, or in a Markdown link destination. Non-ASCII letters stay
 * readable; spaces, parentheses and brackets are encoded.
 */
export function encodeUrlPart(value: string): string {
  let encoded = "";
  for (const char of value) {
    encoded +=
      /^[A-Za-z0-9\-._~!$&'*+,;=:@]$/.test(char) ||
      ((char.codePointAt(0) ?? 0) > 0x7f && !/\s/u.test(char))
        ? char
        : encodeURIComponent(char).replace(
            /[!'()*]/g,
            (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
          );
  }
  return encoded;
}

/**
 * True when the fragment names a heading, or the top of the document:
 * browsers scroll to the top for an empty fragment and for `#top`.
 */
function hasAnchor(anchors: ReadonlySet<string>, fragment: string): boolean {
  return (
    anchors.has(fragment) || fragment === "" || fragment.toLowerCase() === "top"
  );
}

function imageMessage(written: string): string {
  return `${written} is used as an image. Images must be files under ${ASSETS_DIRECTORY}/.`;
}

function suggest(
  fragment: string,
  anchors: ReadonlySet<string> | undefined,
): string {
  if (!anchors) return "";
  const lower = fragment.toLowerCase();
  const match = [...anchors].find((anchor) => anchor === lower);
  return match ? ` Did you mean "#${match}"?` : "";
}

function fail(problem: string, message: string): Resolution {
  return { problem, message };
}

/** How links render in one output of a page. */
export interface RenderTarget {
  /** `site` keeps site-relative URLs; `export` makes every URL absolute. */
  readonly mode: "site" | "export";
  /** Public origin such as `https://docs.knotum.io`, used for exports. */
  readonly origin: string;
  /** Site-relative URL of the page being rendered. */
  readonly pageUrl: string;
  /** Site-relative URL of a published asset, by source path. */
  readonly assetUrl: (sourcePath: string) => string;
}

/** Returns the href a resolved link takes in the given output. */
export function hrefFor(target: LinkTarget, output: RenderTarget): string {
  const absolute = (path: string) =>
    output.mode === "export" ? `${output.origin}${path}` : path;
  const hash = (fragment: string | undefined) =>
    fragment === undefined ? "" : `#${encodeUrlPart(fragment)}`;

  switch (target.kind) {
    case "page":
      return `${absolute(target.url)}${hash(target.fragment)}`;
    case "fragment":
      return output.mode === "export"
        ? `${absolute(output.pageUrl)}${hash(target.fragment)}`
        : hash(target.fragment);
    case "asset":
      return absolute(output.assetUrl(target.sourcePath));
    case "repository":
    case "external":
      return target.url;
  }
}

/**
 * Replaces link destinations in `source` and leaves every other byte,
 * including code examples, untouched. External links keep their original
 * text.
 */
export function rewriteLinks(
  source: string,
  links: readonly ResolvedLink[],
  output: RenderTarget,
): string {
  const edits = links
    .filter((link) => link.target.kind !== "external")
    .map((link) => {
      const { range } = link.occurrence;
      if (!range) {
        throw new Error(
          `Cannot rewrite the link at line ${link.occurrence.line} without a destination range.`,
        );
      }
      return { range, text: hrefFor(link.target, output) };
    })
    .sort((a, b) => b.range.start - a.range.start);

  let result = source;
  for (const { range, text } of edits) {
    result = result.slice(0, range.start) + text + result.slice(range.end);
  }
  return result;
}
