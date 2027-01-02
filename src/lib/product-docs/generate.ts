import { mkdir, readdir, rm, rmdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { error, type Diagnostic } from "./diagnostics.ts";
import { fullText, productIndex, siteIndex, type ExportedProduct } from "./exports.ts";
import type { ImportedProduct } from "./import.ts";
import type { ValidatedRelease } from "./importer.ts";
import { locales, localeOf, localizedPath, type Locale } from "./locale.ts";
import type { NavigationNode } from "./navigation.ts";
import { PAGE_EXTENSION, PUBLIC_DIRECTORY } from "./policy.ts";
import { exportDefinitions, renderExportPage, renderSitePage } from "./render.ts";

/** Pages and navigation that the site compiles, by product. */
export const CONTENT_DIRECTORY = "content/docs";
/** Markdown and AI exports, laid out like their public URLs. */
export const EXPORT_DIRECTORY = "content/export";
/** Directory whose files the site serves as they are. */
export const STATIC_DIRECTORY = "public";
/** Folder of a product below the static directory that holds its assets. */
const PUBLISHED_ASSETS = "assets";
/** Record that earlier versions of the import kept. Nothing reads it. */
const OLD_RECORD_PATH = "content/generated.json";

export interface SiteIdentity {
  readonly name: string;
  readonly origin: string;
}

export type GeneratedFiles = Map<string, string | Uint8Array>;

/** Findings in the documentation of one product. */
export interface ProductFindings {
  readonly release: ValidatedRelease;
  readonly diagnostics: readonly Diagnostic[];
}

export type GenerateResult =
  | { readonly ok: true; readonly files: GeneratedFiles }
  | { readonly ok: false; readonly findings: readonly ProductFindings[] };

/**
 * Builds every file the site needs from the validated products: pages and
 * navigation, Markdown and AI exports and the published assets. All of
 * them come from the same import, so they describe the same commits. Paths
 * are relative to the site root. Writes nothing.
 */
export function generateSite(
  products: readonly ImportedProduct[],
  site: SiteIdentity,
): GenerateResult {
  const files: GeneratedFiles = new Map();
  for (const { release } of products) {
    for (const asset of release.assets) {
      files.set(`${STATIC_DIRECTORY}/${release.product}/${asset.publicPath}`, asset.content);
    }
  }

  for (const locale of locales) {
    const exported: ExportedProduct[] = [];
    for (const { release } of products) {
      if (locale === "de" && !release.de) continue;
      const edition = {
        ...release,
        description: locale === "de" && release.de ? release.de.description : release.description,
        pages: release.pages.filter((page) => localeOf(page.url) === locale),
      };
      const base = localizedPath(locale, `/${release.product}`);
      const pages = new Map<string, string>();

      for (const page of edition.pages) {
        files.set(
          `${CONTENT_DIRECTORY}${base}/${page.publicPath}`,
          renderSitePage(page, edition, site.origin),
        );
        const text = renderExportPage(page, edition, site.origin);
        pages.set(page.url, text);
        files.set(`${EXPORT_DIRECTORY}${page.url}${PAGE_EXTENSION}`, text);
      }

      for (const [folder, meta] of navigationFiles(edition, locale)) {
        const path = [CONTENT_DIRECTORY + base, folder, "meta.json"].filter(Boolean).join("/");
        files.set(path, `${JSON.stringify(meta, null, 2)}\n`);
      }

      const product = { release: edition, base, pages };
      exported.push(product);
      files.set(`${EXPORT_DIRECTORY}${base}/llms.txt`, productIndex(product, site.origin));
      files.set(`${EXPORT_DIRECTORY}${base}/llms-full.txt`, fullText([product], site.origin));
    }

    if (locale === "de" && !exported.length) continue;
    files.set(
      EXPORT_DIRECTORY + localizedPath(locale, "/llms.txt"),
      siteIndex(exported, site, locale),
    );
    files.set(
      EXPORT_DIRECTORY + localizedPath(locale, "/llms-full.txt"),
      fullText(exported, site.origin),
    );
  }

  const findings = ambiguousLabels(
    products.map(({ release }) => release),
    site.origin,
  );
  if (findings.length > 0) return { ok: false, findings };

  return { ok: true, files };
}

interface FolderMeta {
  title: string;
  description?: string;
  root?: true;
  pages: string[];
}

/**
 * Translates the navigation of a product into one `meta.json` per folder,
 * keyed by the folder path below the product. Groups become separators and
 * every item is listed, so the sidebar follows the manifest order.
 */
function navigationFiles(release: ValidatedRelease, locale: Locale): Map<string, FolderMeta> {
  const metas = new Map<string, FolderMeta>();
  // Navigation nodes refer to the English original even in a translated tree.
  const publicPaths = new Map(
    release.pages.map((page) => [`${PUBLIC_DIRECTORY}/${page.publicPath}`, page.publicPath]),
  );
  const label = (name: string) => (locale === "de" ? (release.de?.labels.get(name) ?? name) : name);

  const itemsOf = (nodes: readonly NavigationNode[], folder: string): string[] =>
    nodes.flatMap((node): string[] => {
      switch (node.type) {
        case "page": {
          const path = publicPaths.get(node.sourcePath);
          if (path === undefined) return [];
          // `./` marks a path, so no file name reads as other syntax. The
          // extension tells the page `tools.md` from the folder `tools`.
          return [`./${path.slice(folder ? folder.length + 1 : 0)}`];
        }
        case "group": {
          const children = itemsOf(node.children, folder);
          return children.length ? [`---${label(node.label)}---`, ...children] : [];
        }
        case "folder": {
          const children = itemsOf(node.children, node.path);
          if (!children.length) return [];
          metas.set(node.path, { title: label(node.label), pages: children });
          return [`./${node.path.slice(folder ? folder.length + 1 : 0)}`];
        }
      }
    });

  metas.set("", {
    title: release.title,
    description: release.description,
    root: true,
    pages: itemsOf(release.navigation, ""),
  });
  return metas;
}

/**
 * Finds link labels that two pages define with different destinations, by
 * the product of the later page. Full-text exports join pages, and a reader
 * of the joined text follows the first definition of a label for every
 * page. The site joins every product in a language, so the import checks
 * them together. A product can check its own pages before a release.
 */
export function ambiguousLabels(
  releases: readonly ValidatedRelease[],
  origin: string,
): ProductFindings[] {
  const first = new Map<string, { href: string; where: string }>();
  const findings: ProductFindings[] = [];

  for (const release of releases) {
    const diagnostics: Diagnostic[] = [];

    for (const page of release.pages) {
      const where = `${release.repository}:${page.sourcePath}`;

      for (const [label, href] of exportDefinitions(page, release, origin)) {
        const key = `${localeOf(page.url)}:${label}`;
        const earlier = first.get(key);
        if (!earlier) {
          first.set(key, { href, where });
        } else if (earlier.href !== href) {
          const occurrence = page.links.find((link) => link.occurrence.label === label)?.occurrence;
          diagnostics.push(
            error(
              "export/ambiguous-label",
              `The link label ${JSON.stringify(label)} is also defined in ${earlier.where} with another destination. Rename one of them, because full-text exports join both pages.`,
              { file: page.sourcePath, line: occurrence?.line, column: occurrence?.column },
            ),
          );
        }
      }
    }
    if (diagnostics.length > 0) findings.push({ release, diagnostics });
  }
  return findings;
}

/**
 * Replaces the generated files below `root`. Removes what an earlier run
 * wrote first, so pages and assets that are no longer published disappear.
 * The import owns the two content directories and every
 * `public/<product>/assets`, as `.gitignore` says, and nothing else.
 */
export async function writeSite(files: GeneratedFiles, root: string): Promise<void> {
  for (const path of [CONTENT_DIRECTORY, EXPORT_DIRECTORY, OLD_RECORD_PATH]) {
    await rm(join(root, path), { recursive: true, force: true });
  }

  const published = await readdir(join(root, STATIC_DIRECTORY), { withFileTypes: true }).catch(
    () => [],
  );
  for (const entry of published) {
    if (!entry.isDirectory()) continue;
    const directory = join(root, STATIC_DIRECTORY, entry.name);
    await rm(join(directory, PUBLISHED_ASSETS), { recursive: true, force: true });
    // Only when the assets were all it held: other files are not generated.
    await rmdir(directory).catch(() => undefined);
  }
  // The site reads this directory even when no product is pinned.
  await mkdir(join(root, CONTENT_DIRECTORY), { recursive: true });
  await mkdir(join(root, EXPORT_DIRECTORY), { recursive: true });

  for (const [path, content] of files) {
    const target = join(root, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content);
  }
}
