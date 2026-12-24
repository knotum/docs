import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { error, type Diagnostic } from "./diagnostics.ts";
import { fullText, productIndex, siteIndex, type ExportedProduct } from "./exports.ts";
import type { ImportedProduct } from "./import.ts";
import type { ValidatedRelease } from "./importer.ts";
import type { NavigationNode } from "./navigation.ts";
import { PAGE_EXTENSION } from "./policy.ts";
import { exportDefinitions, renderExportPage, renderSitePage } from "./render.ts";

/** Pages and navigation that the site compiles, by product. */
export const CONTENT_DIRECTORY = "content/docs";
/** Markdown and AI exports, laid out like their public URLs. */
export const EXPORT_DIRECTORY = "content/export";
/** Directory whose files the site serves as they are. */
export const STATIC_DIRECTORY = "public";
/** Record of what the last run wrote outside the two content directories. */
const RECORD_PATH = "content/generated.json";

export interface SiteIdentity {
  readonly name: string;
  readonly origin: string;
}

export type GeneratedFiles = Map<string, string | Uint8Array>;

export type GenerateResult =
  | { readonly ok: true; readonly files: GeneratedFiles }
  | { readonly ok: false; readonly diagnostics: readonly Diagnostic[] };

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
  const exported: ExportedProduct[] = [];

  for (const { release } of products) {
    const pages = new Map<string, string>();

    for (const page of release.pages) {
      files.set(
        `${CONTENT_DIRECTORY}/${release.product}/${page.publicPath}`,
        renderSitePage(page, release, site.origin),
      );

      const text = renderExportPage(page, release, site.origin);
      pages.set(page.url, text);
      files.set(`${EXPORT_DIRECTORY}${page.url}${PAGE_EXTENSION}`, text);
    }

    for (const [folder, meta] of navigationFiles(release)) {
      const path = [CONTENT_DIRECTORY, release.product, folder, "meta.json"]
        .filter(Boolean)
        .join("/");
      files.set(path, `${JSON.stringify(meta, null, 2)}\n`);
    }

    for (const asset of release.assets) {
      files.set(
        `${STATIC_DIRECTORY}/${release.product}/${asset.publicPath}`,
        asset.content,
      );
    }

    const product = { release, pages };
    exported.push(product);
    files.set(
      `${EXPORT_DIRECTORY}/${release.product}/llms.txt`,
      productIndex(product, site.origin),
    );
    files.set(
      `${EXPORT_DIRECTORY}/${release.product}/llms-full.txt`,
      fullText([product], site.origin),
    );
  }

  const diagnostics = ambiguousLabels(products, site.origin);
  if (diagnostics.length > 0) return { ok: false, diagnostics };

  files.set(`${EXPORT_DIRECTORY}/llms.txt`, siteIndex(exported, site));
  files.set(`${EXPORT_DIRECTORY}/llms-full.txt`, fullText(exported, site.origin));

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
function navigationFiles(release: ValidatedRelease): Map<string, FolderMeta> {
  const metas = new Map<string, FolderMeta>();
  const publicPaths = new Map(release.pages.map((page) => [page.sourcePath, page.publicPath]));

  const itemsOf = (nodes: readonly NavigationNode[], folder: string): string[] =>
    nodes.flatMap((node): string[] => {
      switch (node.type) {
        case "page": {
          const path = publicPaths.get(node.sourcePath);
          if (path === undefined) throw new Error(`${node.sourcePath} is not a listed page.`);
          // `./` marks a path, so no file name reads as other syntax.
          return [`./${path.slice(folder ? folder.length + 1 : 0, -PAGE_EXTENSION.length)}`];
        }
        case "group":
          return [`---${node.label}---`, ...itemsOf(node.children, folder)];
        case "folder":
          metas.set(node.path, {
            title: node.label,
            pages: itemsOf(node.children, node.path),
          });
          return [`./${node.path.slice(folder ? folder.length + 1 : 0)}`];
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
 * Finds link labels that two pages define with different destinations.
 * Full-text exports join pages, and a reader of the joined text follows
 * the first definition of a label for every page.
 */
function ambiguousLabels(
  products: readonly ImportedProduct[],
  origin: string,
): Diagnostic[] {
  const first = new Map<string, { href: string; where: string }>();
  const diagnostics: Diagnostic[] = [];

  for (const { release } of products) {
    for (const page of release.pages) {
      const where = `${release.repository}:${page.sourcePath}`;

      for (const [label, href] of exportDefinitions(page, release, origin)) {
        const earlier = first.get(label);
        if (!earlier) {
          first.set(label, { href, where });
        } else if (earlier.href !== href) {
          const occurrence = page.links.find(
            (link) => link.occurrence.label === label,
          )?.occurrence;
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
  }
  return diagnostics;
}

/**
 * Replaces the generated files below `root`. Removes what an earlier run
 * wrote first, so pages and assets that are no longer published disappear.
 */
export async function writeSite(files: GeneratedFiles, root: string): Promise<void> {
  const record = await readFile(join(root, RECORD_PATH), "utf8")
    .then((text) => JSON.parse(text) as { directories?: unknown })
    .catch(() => ({ directories: [] }));
  const earlier = Array.isArray(record.directories)
    ? record.directories.filter(
        (path): path is string =>
          typeof path === "string" && /^public\/[a-z0-9-]+\/assets$/.test(path),
      )
    : [];

  const assetDirectories = new Set<string>();
  for (const path of files.keys()) {
    const match = /^public\/[a-z0-9-]+\/assets(?=\/)/.exec(path);
    if (match) assetDirectories.add(match[0]);
  }

  for (const directory of [CONTENT_DIRECTORY, EXPORT_DIRECTORY, ...earlier, ...assetDirectories]) {
    await rm(join(root, directory), { recursive: true, force: true });
  }
  // The site reads this directory even when no product is pinned.
  await mkdir(join(root, CONTENT_DIRECTORY), { recursive: true });
  await mkdir(join(root, EXPORT_DIRECTORY), { recursive: true });

  for (const [path, content] of files) {
    const target = join(root, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content);
  }

  await writeFile(
    join(root, RECORD_PATH),
    `${JSON.stringify({ directories: [...assetDirectories].sort() }, null, 2)}\n`,
  );
}

