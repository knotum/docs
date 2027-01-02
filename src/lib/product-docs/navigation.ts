import { error, type Diagnostic } from "./diagnostics.ts";
import { localizedPath } from "./locale.ts";
import type { Manifest, ManifestEntry, ManifestPage } from "./manifest.ts";
import {
  MANIFEST_PATH,
  PRODUCT_EXPORT_FILES,
  PRODUCT_SLUG_PATTERN,
  PUBLIC_DIRECTORY,
  RESERVED_PRODUCT_SLUGS,
  RESERVED_URL_PATHS,
  RESERVED_URL_SUFFIXES,
} from "./policy.ts";
import { resolveUrl } from "./resolve-url.ts";
import type { FileIndex } from "./snapshot.ts";

/** A listed page with its public URL. */
export interface PlannedPage {
  /** Repository-relative path, such as `docs/public/guides/index.md`. */
  readonly sourcePath: string;
  /** Path within a language, such as `guides/index.md`. */
  readonly publicPath: string;
  /** Site-relative URL, such as `/sheetsmith/guides`. */
  readonly url: string;
  /** Sidebar label override from the manifest. */
  readonly label?: string;
}

export interface NavigationPage {
  readonly type: "page";
  readonly sourcePath: string;
}

export interface NavigationGroup {
  readonly type: "group";
  readonly label: string;
  readonly children: readonly NavigationPage[];
}

export interface NavigationFolder {
  readonly type: "folder";
  readonly label: string;
  /** Folder path relative to the public directory, such as `guides/printing`. */
  readonly path: string;
  readonly children: readonly NavigationNode[];
}

export type NavigationNode = NavigationPage | NavigationGroup | NavigationFolder;

/** Pages in manifest order and the navigation tree that orders them. */
export interface PublicationPlan {
  readonly product: string;
  readonly title: string;
  readonly description: string;
  readonly de?: Manifest["de"];
  readonly pages: readonly PlannedPage[];
  readonly navigation: readonly NavigationNode[];
}

export type PlanResult =
  | { readonly ok: true; readonly plan: PublicationPlan }
  | { readonly ok: false; readonly diagnostics: readonly Diagnostic[] };

/** Folder below the public directory that only holds assets. */
const ASSETS_FOLDER = "assets";

/**
 * Derives the product URL prefix from a GitHub `owner/name` repository.
 * Returns `undefined` when the name cannot serve as a URL prefix.
 */
export function productSlugFromRepository(
  repository: string,
): string | undefined {
  const match = /^[A-Za-z0-9-]+\/([A-Za-z0-9._-]+)$/.exec(repository);
  const slug = match?.[1];

  if (
    !slug ||
    !PRODUCT_SLUG_PATTERN.test(slug) ||
    RESERVED_PRODUCT_SLUGS.includes(slug)
  ) {
    return undefined;
  }

  return slug;
}

/**
 * Maps the manifest to public URLs and checks the publication boundary:
 * listed pages must exist as regular files under the public directory, the
 * product needs an entry page, and every final URL must be unique and must not
 * claim a platform endpoint.
 */
export function planPublication(
  manifest: Manifest,
  product: string,
  files: FileIndex,
): PlanResult {
  const diagnostics: Diagnostic[] = [];
  const pages: PlannedPage[] = [];
  const claimed = new Map<string, PlannedPage>();
  const folders = new Set<string>();
  const report = (code: string, message: string) =>
    diagnostics.push(error(code, message, { file: MANIFEST_PATH }));

  if (!PRODUCT_SLUG_PATTERN.test(product)) {
    report(
      "product/invalid-slug",
      `Product prefix "${product}" must use lowercase letters, digits and single hyphens.`,
    );
  } else if (RESERVED_PRODUCT_SLUGS.includes(product)) {
    report(
      "product/reserved-slug",
      `Product prefix "/${product}" is reserved by the platform.`,
    );
  }

  const addPage = (entry: ManifestPage, folder: string): NavigationPage => {
    const publicPath = folder ? `${folder}/${entry.file}` : entry.file;
    const sourcePath = `${PUBLIC_DIRECTORY}/${publicPath}`;
    const url = resolveUrl(product, publicPath);
    const page: PlannedPage = entry.label
      ? { sourcePath, publicPath, url, label: entry.label }
      : { sourcePath, publicPath, url };

    checkSourceFile(page, entry.location, files, report);
    checkUrl(page, entry.location, product, claimed, report);
    pages.push(page);

    return { type: "page", sourcePath };
  };

  const visit = (
    entries: readonly ManifestEntry[],
    folder: string,
  ): NavigationNode[] =>
    entries.map((entry): NavigationNode => {
      switch (entry.kind) {
        case "page":
          return addPage(entry, folder);
        case "group":
          return {
            type: "group",
            label: entry.label,
            children: entry.pages.map((page) => addPage(page, folder)),
          };
        case "folder": {
          const path = folder ? `${folder}/${entry.folder}` : entry.folder;
          if (path === "de" && manifest.de) {
            report("manifest/reserved-folder", `${entry.location}: docs/public/de/ holds translations.`);
          }
          if (path === ASSETS_FOLDER) {
            report(
              "manifest/reserved-folder",
              `${entry.location}: ${PUBLIC_DIRECTORY}/${ASSETS_FOLDER}/ is reserved for assets and cannot hold pages.`,
            );
          }
          if (folders.has(path)) {
            report(
              "manifest/duplicate-folder",
              `${entry.location} lists the folder ${path} a second time. List all of its pages in one folder entry.`,
            );
          }
          folders.add(path);

          return {
            type: "folder",
            label: entry.label,
            path,
            children: visit(entry.entries, path),
          };
        }
      }
    });

  const navigation = visit(manifest.entries, "");

  // Only siblings of listed pages can be translations. Resolve both languages
  // in one pass so relative links can cross locales and use shared assets.
  if (manifest.de) {
    for (const page of pages.slice()) {
      const sourcePath = `${PUBLIC_DIRECTORY}/de/${page.publicPath}`;
      if (!files.get(sourcePath) && page.publicPath !== "index.md") continue;
      const translation = {
        sourcePath,
        publicPath: page.publicPath,
        url: localizedPath("de", page.url),
        label: page.label ? manifest.de.labels.get(page.label) : undefined,
      };
      checkSourceFile(translation, "manifest.de", files, report);
      pages.push(translation);
    }
  }

  if (!pages.some((page) => page.publicPath === "index.md")) {
    report(
      "manifest/missing-index",
      `List ${PUBLIC_DIRECTORY}/index.md at the top level as the product's entry page.`,
    );
  }

  if (diagnostics.length > 0) return { ok: false, diagnostics };

  return {
    ok: true,
    plan: {
      product,
      title: manifest.title,
      description: manifest.description,
      ...(manifest.de && { de: manifest.de }),
      pages,
      navigation,
    },
  };
}

function checkSourceFile(
  page: PlannedPage,
  location: string,
  files: FileIndex,
  report: (code: string, message: string) => void,
): void {
  const entry = files.get(page.sourcePath);

  if (!entry) {
    report(
      "page/missing",
      `${location} lists ${page.sourcePath}, which does not exist.`,
    );
  } else if (entry.kind !== "file") {
    report(
      "page/not-regular-file",
      `${location} lists ${page.sourcePath}, which is a ${entry.kind}, not a regular file.`,
    );
  }
}

function checkUrl(
  page: PlannedPage,
  location: string,
  product: string,
  claimed: Map<string, PlannedPage>,
  report: (code: string, message: string) => void,
): void {
  const owner = claimed.get(page.url);
  if (owner) {
    report(
      "url/duplicate",
      owner.sourcePath === page.sourcePath
        ? `${location} lists ${page.sourcePath} a second time.`
        : `${location}: ${page.sourcePath} and ${owner.sourcePath} both claim ${page.url}.`,
    );
    return;
  }
  claimed.set(page.url, page);

  const exportPaths = PRODUCT_EXPORT_FILES.map((name) => `/${product}/${name}`);
  const suffix = RESERVED_URL_SUFFIXES.find((end) => page.url.endsWith(end));

  if (RESERVED_URL_PATHS.includes(page.url) || exportPaths.includes(page.url)) {
    report(
      "url/reserved",
      `${location}: ${page.sourcePath} would claim ${page.url}, which is a platform endpoint.`,
    );
  } else if (suffix) {
    report(
      "url/reserved",
      `${location}: ${page.sourcePath} would claim ${page.url}, which ends in "${suffix}" like a Markdown or export endpoint.`,
    );
  }
}
