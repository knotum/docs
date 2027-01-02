import { fromMarkdown } from "mdast-util-from-markdown";
import { localeOf, type Locale } from "./locale.ts";
import type { ValidatedRelease } from "./importer.ts";

/** A product with the export text of each page, in manifest order. */
export interface ExportedProduct {
  readonly release: ValidatedRelease;
  readonly base: string;
  /** Export Markdown by page URL. */
  readonly pages: ReadonlyMap<string, string>;
}

/**
 * Escapes text for use as the label of a Markdown link, so a title such as
 * `__init__` or `<https://example.com>` reads as the text it is.
 */
function label(text: string): string {
  return text.replace(/[\\[\]`*_<>&~]/g, (char) => `\\${char}`);
}

/**
 * Closes a code block that a page leaves open at its end, which Markdown
 * allows. In a joined text the block would take in the pages after it.
 */
export function closeOpenFence(text: string): string {
  const last = fromMarkdown(text).children.at(-1);
  if (last?.type !== "code" || !last.position) return text;

  const lines = text
    .slice(last.position.start.offset, last.position.end.offset)
    .split(/\r?\n|\r/);
  const fence = /^ {0,3}(`{3,}|~{3,})/.exec(lines[0] ?? "")?.[1];
  // No fence: the block is indented code, which ends with its last line.
  if (fence === undefined) return text;

  const closing = new RegExp(`^ {0,3}${fence[0]}{${fence.length},}[ \\t]*$`);
  if (lines.length > 1 && closing.test(lines.at(-1) ?? "")) return text;
  return `${text.trimEnd()}\n${fence}\n`;
}

/** The site index: one link per product index. */
export function siteIndex(
  products: readonly ExportedProduct[],
  site: { readonly name: string; readonly origin: string },
  locale: Locale,
): string {
  const lines = [`# ${site.name}`, "", locale === "de" ? "## Produkte" : "## Products", ""];

  for (const { release, base } of products) {
    lines.push(
      `- [${label(release.title)}](${site.origin}${base}/llms.txt): ${release.description}`,
    );
  }
  return `${lines.join("\n")}\n`;
}

/** A product index: its full text and its pages in manifest order. */
export function productIndex(product: ExportedProduct, origin: string): string {
  const { release, base } = product;
  const german = localeOf(base) === "de";
  const lines = [
    `# ${release.title}`,
    "",
    `> ${release.description}`,
    "",
    `- [${german ? "Volltext" : "Full text"}](${origin}${base}/llms-full.txt)`,
    "",
    german ? "## Seiten" : "## Pages",
    "",
    ...release.pages.map((page) => `- [${label(page.title)}](${origin}${page.url})`),
  ];
  return `${lines.join("\n")}\n`;
}

/**
 * The full text of the given products. Each page starts with its absolute
 * URL, which identifies it among pages that share headings.
 */
export function fullText(products: readonly ExportedProduct[], origin: string): string {
  const sections: string[] = [];

  for (const { release, pages } of products) {
    for (const page of release.pages) {
      const text = pages.get(page.url);
      if (text === undefined) throw new Error(`No export text for ${page.url}.`);
      sections.push(`Page: ${origin}${page.url}\n\n${closeOpenFence(text).trimEnd()}\n`);
    }
  }
  return sections.join("\n---\n\n");
}
