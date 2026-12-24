import type { ValidatedPage, ValidatedRelease } from "./importer.ts";
import { hrefFor, rewriteLinks, type RenderTarget } from "./links.ts";

/** Data that the site reads from the frontmatter of a generated page. */
export interface PageFrontmatter {
  /** Text of the opening H1. */
  readonly title: string;
  /** Product description, on the entry page of a product only. */
  readonly description?: string;
  /** Sidebar label, when the manifest overrides the title. */
  readonly navigationTitle?: string;
  /** Anchor id of the title, so links to the H1 keep working. */
  readonly titleId: string;
  /** Where the page comes from, for the link to its source. */
  readonly source: {
    readonly repository: string;
    readonly commit: string;
    readonly path: string;
  };
}

function target(
  mode: RenderTarget["mode"],
  page: ValidatedPage,
  release: ValidatedRelease,
  origin: string,
): RenderTarget {
  const assets = new Map(release.assets.map((asset) => [asset.sourcePath, asset.url]));

  return {
    mode,
    origin,
    pageUrl: page.url,
    assetUrl: (sourcePath) => {
      const url = assets.get(sourcePath);
      if (!url) throw new Error(`${sourcePath} is not a published asset.`);
      return url;
    },
  };
}

/**
 * Renders a page for the website: the source with site-relative links and
 * the data of the page as frontmatter. Every other byte stays as written.
 */
export function renderSitePage(
  page: ValidatedPage,
  release: ValidatedRelease,
  origin: string,
): string {
  const isEntry = page.url === `/${release.product}`;
  const frontmatter: PageFrontmatter = {
    title: page.title,
    ...(isEntry ? { description: release.description } : {}),
    ...(page.navigationTitle !== page.title
      ? { navigationTitle: page.navigationTitle }
      : {}),
    titleId: page.headings[0]?.id ?? "",
    source: {
      repository: release.repository,
      commit: release.commit,
      path: page.sourcePath,
    },
  };

  // JSON values are valid YAML, which keeps every character of a title intact.
  const lines = Object.entries(frontmatter).map(
    ([key, value]) => `${key}: ${JSON.stringify(value)}`,
  );
  const body = rewriteLinks(page.source, page.links, target("site", page, release, origin));

  return `---\n${lines.join("\n")}\n---\n\n${body}`;
}

/**
 * Renders a page for Markdown and AI exports: the source with absolute
 * URLs, so every link works without a base URL.
 */
export function renderExportPage(
  page: ValidatedPage,
  release: ValidatedRelease,
  origin: string,
): string {
  return rewriteLinks(page.source, page.links, target("export", page, release, origin));
}

/** Destination that a link label gets in exports, by label. */
export function exportDefinitions(
  page: ValidatedPage,
  release: ValidatedRelease,
  origin: string,
): Map<string, string> {
  const output = target("export", page, release, origin);
  const definitions = new Map<string, string>();

  for (const link of page.links) {
    const { kind, label } = link.occurrence;
    if (kind === "definition" && label !== undefined) {
      definitions.set(label, hrefFor(link.target, output));
    }
  }
  return definitions;
}
