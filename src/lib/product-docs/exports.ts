import type { ValidatedRelease } from "./importer.ts";

/** A product with the export text of each page, in manifest order. */
export interface ExportedProduct {
  readonly release: ValidatedRelease;
  /** Export Markdown by page URL. */
  readonly pages: ReadonlyMap<string, string>;
}

/** Escapes text for use as the label of a Markdown link. */
function label(text: string): string {
  return text.replace(/[\\[\]]/g, (char) => `\\${char}`);
}

/** The site index: one link per product index. */
export function siteIndex(
  products: readonly ExportedProduct[],
  site: { readonly name: string; readonly origin: string },
): string {
  const lines = [`# ${site.name}`, "", "## Products", ""];

  for (const { release } of products) {
    lines.push(
      `- [${label(release.title)}](${site.origin}/${release.product}/llms.txt): ${release.description}`,
    );
  }
  return `${lines.join("\n")}\n`;
}

/** A product index: its full text and its pages in manifest order. */
export function productIndex(product: ExportedProduct, origin: string): string {
  const { release } = product;
  const lines = [
    `# ${release.title}`,
    "",
    `> ${release.description}`,
    "",
    `- [Full text](${origin}/${release.product}/llms-full.txt)`,
    "",
    "## Pages",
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
      sections.push(`Page: ${origin}${page.url}\n\n${text.trimEnd()}\n`);
    }
  }
  return sections.join("\n---\n\n");
}
