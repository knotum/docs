import GithubSlugger from "github-slugger";
import type {
  Definition,
  Heading as HeadingNode,
  Html,
  Image,
  Link,
  Nodes,
  Root,
} from "mdast";
import {
  fromMarkdown,
  type CompileContext,
  type Extension,
  type Token,
} from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { toString } from "mdast-util-to-string";
import { gfm } from "micromark-extension-gfm";
import { error, warning, type Diagnostic } from "./diagnostics.ts";

export interface PageHeading {
  readonly depth: number;
  readonly text: string;
  /** Anchor id as GitHub assigns it, including `-1` suffixes for repeats. */
  readonly id: string;
  readonly line: number;
}

/** Source range of a link destination, in UTF-16 code units. */
export interface SourceRange {
  readonly start: number;
  readonly end: number;
}

export type LinkUse = "link" | "image";

/**
 * A link or image destination written in the page.
 *
 * `definition` covers reference-style links: `[text][ref]` and `![alt][ref]`
 * share the destination of `[ref]: target`, so the definition carries the
 * uses of every reference to it. `autolink` is `<https://…>`; `literal` is a
 * GitHub autolink literal such as `www.example.com` in prose.
 */
export interface LinkOccurrence {
  readonly kind: "link" | "image" | "definition" | "autolink" | "literal";
  /** Destination with escapes and character references decoded. */
  readonly url: string;
  /** How the destination renders; empty for a definition nobody references. */
  readonly uses: readonly LinkUse[];
  readonly line: number;
  readonly column: number;
  /** Where the destination text sits in the source; absent for autolinks. */
  readonly range?: SourceRange;
  /** Normalised label of a definition, which its references match. */
  readonly label?: string;
}

export interface PageAnalysis {
  /** The analysed source, without a byte order mark. */
  readonly source: string;
  /** Text of the opening H1, or `undefined` when the page has none. */
  readonly title?: string;
  readonly headings: readonly PageHeading[];
  readonly links: readonly LinkOccurrence[];
  readonly diagnostics: readonly Diagnostic[];
}

const FRONTMATTER = /^(?:---|\+\+\+)[ \t]*\r?\n/;
/** A complete frontmatter block, from its opening to its closing fence. */
const FRONTMATTER_BLOCK =
  /^(---|\+\+\+)[ \t]*\r?\n[\s\S]*?\r?\n\1[ \t]*(?:\r?\n|$)/;
/**
 * An HTML comment as browsers read it. A comment cannot start with `>` or
 * `->` and ends at the first `-->` or `--!>`, so `<!-- a --!><img>` is a
 * comment followed by markup.
 */
const HTML_COMMENT = /<!--(?!-?>)(?:(?!--!?>)[\s\S])*-->/g;

/**
 * Parses a portable Markdown page (CommonMark with GitHub extensions) and
 * extracts what publication needs: the title from the first H1, heading
 * anchors, and every link and image destination with its source range.
 * Code blocks and inline code never produce links.
 */
export function analyzePage(source: string, file: string): PageAnalysis {
  const text = source.replace(/^\uFEFF/, "");
  const { tree, ranges } = parse(text);
  const diagnostics: Diagnostic[] = [];
  const at = (node: Nodes) => ({
    file,
    line: node.position?.start.line,
    column: node.position?.start.column,
  });

  if (FRONTMATTER.test(text)) {
    diagnostics.push(
      error(
        "page/frontmatter",
        "Pages must not start with frontmatter. The title comes from the first H1 and navigation from the manifest.",
        { file, line: 1, column: 1 },
      ),
    );
  }

  const headings = collectHeadings(tree);
  const title = readTitle(tree, file, at, diagnostics);

  for (const heading of headings.slice(1)) {
    if (heading.depth === 1 && title !== undefined) {
      diagnostics.push(
        warning(
          "page/multiple-h1",
          `The page has another H1 "${heading.text}". Only the first H1 is the page title; use H2 for sections.`,
          { file, line: heading.line, column: 1 },
        ),
      );
    }
  }

  const links: LinkOccurrence[] = [];
  const uses = collectReferenceUses(tree);
  const defined = new Set<string>();

  walk(tree, (node, hasPosition) => {
    switch (node.type) {
      case "html":
        checkHtml(node, at(node), diagnostics);
        break;
      case "heading":
        if (containsHtml(node)) {
          diagnostics.push(
            error(
              "page/heading-comment",
              "Move the HTML comment out of the heading. It would become part of the heading's anchor.",
              at(node),
            ),
          );
        }
        break;
      case "definition":
        // Only the first definition of a label is ever used.
        if (defined.has(node.identifier)) {
          diagnostics.push(
            error(
              "page/duplicate-definition",
              `The link label "${node.label ?? node.identifier}" is defined a second time. Only the first definition is used.`,
              at(node),
            ),
          );
          break;
        }
        defined.add(node.identifier);
        links.push(toOccurrence(node, ranges.get(node), uses, text, hasPosition));
        break;
      case "link":
      case "image":
        links.push(toOccurrence(node, ranges.get(node), uses, text, hasPosition));
        break;
    }
  });

  return { source: text, title, headings, links, diagnostics };
}

/**
 * Returns the GitHub anchor ids of a Markdown file. Used to validate
 * fragments that point into repository files outside the published pages.
 */
export function headingIds(source: string): Set<string> {
  // GitHub shows frontmatter as a table, never as headings.
  const text = source.replace(/^\uFEFF/, "").replace(FRONTMATTER_BLOCK, "");
  const { tree } = parse(text);
  return new Set(collectHeadings(tree).map((heading) => heading.id));
}

function parse(text: string): {
  tree: Root;
  ranges: WeakMap<Nodes, SourceRange>;
} {
  const ranges = new WeakMap<Nodes, SourceRange>();

  // Records the exact destination text so it can be rewritten in place.
  // Mirrors the default handler, which only stores the decoded URL.
  function onExitDestination(this: CompileContext, token: Token): undefined {
    const url = this.resume();
    const node = this.stack.at(-1);

    if (
      node &&
      (node.type === "link" ||
        node.type === "image" ||
        node.type === "definition")
    ) {
      node.url = url;
      ranges.set(node, { start: token.start.offset, end: token.end.offset });
    }
  }

  const destinations: Extension = {
    exit: {
      resourceDestinationString: onExitDestination,
      definitionDestinationString: onExitDestination,
    },
  };

  const tree = fromMarkdown(text, {
    extensions: [gfm()],
    mdastExtensions: [gfmFromMarkdown(), destinations],
  });

  return { tree, ranges };
}

function collectHeadings(tree: Root): PageHeading[] {
  return headingAnchors(tree).map(({ node, id }) => ({
    depth: node.depth,
    text: headingText(node),
    id,
    line: node.position?.start.line ?? 0,
  }));
}

/**
 * Pairs every heading of a parsed page with its anchor id, in document
 * order. The site assigns exactly these ids when it renders a page, so an
 * anchor that validation accepts exists on the published page.
 */
export function headingAnchors(
  tree: Root,
): { node: HeadingNode; id: string }[] {
  const slugger = new GithubSlugger();
  const anchors: { node: HeadingNode; id: string }[] = [];

  const visit = (node: Nodes): void => {
    if (node.type === "heading") {
      // Like GitHub: raw text, no image alt, whitespace kept.
      const text = toString(node, { includeImageAlt: false });
      anchors.push({ node, id: slugger.slug(text) });
      return;
    }
    if ("children" in node) node.children.forEach(visit);
  };
  visit(tree);

  return anchors;
}

/**
 * Returns the H1 that opens a page. Only HTML comments and link
 * definitions may come before it.
 */
export function titleHeading(tree: Root): HeadingNode | undefined {
  const first = tree.children.find(
    (node) => node.type !== "definition" && !isCommentOnly(node),
  );
  return first?.type === "heading" && first.depth === 1 ? first : undefined;
}

function readTitle(
  tree: Root,
  file: string,
  at: (node: Nodes) => { file: string; line?: number; column?: number },
  diagnostics: Diagnostic[],
): string | undefined {
  const first = tree.children.find(
    (node) => node.type !== "definition" && !isCommentOnly(node),
  );

  if (first?.type === "heading" && first.depth === 1) {
    const title = headingText(first);
    if (title) return title;

    diagnostics.push(
      error("page/missing-title", "The opening H1 has no text.", at(first)),
    );
    return undefined;
  }

  let laterH1: HeadingNode | undefined;
  walk(tree, (node) => {
    if (!laterH1 && node.type === "heading" && node.depth === 1) laterH1 = node;
  });

  diagnostics.push(
    laterH1
      ? error(
          "page/title-not-first",
          "Content appears before the first H1. Start the page with its H1 title.",
          first ? at(first) : { file },
        )
      : error(
          "page/missing-title",
          "Add an H1 heading at the top of the page. It becomes the page title, even when the manifest sets a navigation label.",
          { file, line: 1, column: 1 },
        ),
  );
  return undefined;
}

/** Readable text of a heading: no image alt, no HTML, line breaks as spaces. */
function headingText(node: HeadingNode): string {
  const read = (child: Nodes): string => {
    if (child.type === "break") return " ";
    if (child.type === "html" || child.type === "image") return "";
    if ("children" in child) return child.children.map(read).join("");
    return "value" in child ? child.value : "";
  };

  return read(node).replace(/\s+/g, " ").trim();
}

function containsHtml(node: Nodes): boolean {
  if (node.type === "html") return true;
  return "children" in node && node.children.some(containsHtml);
}

function collectReferenceUses(tree: Root): Map<string, Set<LinkUse>> {
  const uses = new Map<string, Set<LinkUse>>();

  walk(tree, (node) => {
    if (node.type !== "linkReference" && node.type !== "imageReference") return;
    const set = uses.get(node.identifier) ?? new Set<LinkUse>();
    set.add(node.type === "imageReference" ? "image" : "link");
    uses.set(node.identifier, set);
  });

  return uses;
}

function toOccurrence(
  node: Link | Image | Definition,
  range: SourceRange | undefined,
  referenceUses: Map<string, Set<LinkUse>>,
  source: string,
  hasPosition: boolean,
): LinkOccurrence {
  const line = node.position?.start.line ?? 0;
  const column = node.position?.start.column ?? 0;
  const at = { line, column, ...(range ? { range } : {}) };

  if (node.type === "definition") {
    // An unused definition renders nothing, so it has no uses.
    const uses = [...(referenceUses.get(node.identifier) ?? [])].sort();
    return {
      kind: "definition",
      url: node.url,
      uses,
      ...at,
      label: node.identifier,
    };
  }

  const uses: LinkUse[] = [node.type === "image" ? "image" : "link"];
  // `[text]()` and `[text](<>)` have no destination text either.
  if (range || node.type === "image" || node.url === "") {
    return { kind: node.type, url: node.url, uses, ...at };
  }

  // Without a destination, the link is `<https://…>` or a GFM literal.
  // Literals are found after parsing and have no position of their own.
  const start = hasPosition ? node.position?.start.offset : undefined;
  const kind =
    start !== undefined && source[start] === "<" ? "autolink" : "literal";
  return { kind, url: node.url, uses, ...at };
}

function checkHtml(
  node: Html,
  location: { file: string; line?: number; column?: number },
  diagnostics: Diagnostic[],
): void {
  if (isCommentOnly(node)) return;

  diagnostics.push(
    error(
      "page/raw-html",
      "Raw HTML is not published. Use Markdown instead; HTML comments are allowed.",
      location,
    ),
  );
}

function isCommentOnly(node: Nodes): boolean {
  return (
    node.type === "html" && node.value.replace(HTML_COMMENT, "").trim() === ""
  );
}

/**
 * Visits every node. A node without a position, such as a GFM literal, takes
 * the position of its parent, so findings still point at a line.
 */
function walk(
  node: Nodes,
  visit: (node: Nodes, hasPosition: boolean) => void,
): void {
  visit(node, true);
  if (!("children" in node)) return;

  for (const child of node.children) {
    if (child.position) {
      walk(child, visit);
    } else {
      child.position = node.position;
      visit(child, false);
      // Children of a literal are plain text.
    }
  }
}
