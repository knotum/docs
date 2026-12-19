import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { ValidatedPage, ValidatedRelease } from "./importer.ts";
import { rewriteLinks } from "./links.ts";
import type { NavigationNode } from "./navigation.ts";
import type { SnapshotSource } from "./snapshot.ts";

export const RELEASE_SCHEMA_VERSION = 1;
export const RELEASE_FILE = "release.json";

export interface StageOptions {
  /** Public origin of the documentation site, such as `https://docs.knotum.io`. */
  readonly origin: string;
}

export type ReleaseNavigationNode =
  | { readonly type: "page"; readonly title: string; readonly url: string }
  | {
      readonly type: "group";
      readonly title: string;
      readonly children: readonly ReleaseNavigationNode[];
    }
  | {
      readonly type: "folder";
      readonly title: string;
      readonly path: string;
      readonly children: readonly ReleaseNavigationNode[];
    };

export interface ReleasePage {
  readonly url: string;
  readonly sourcePath: string;
  readonly title: string;
  readonly navigationTitle: string;
  readonly headings: readonly {
    readonly depth: number;
    readonly text: string;
    readonly id: string;
  }[];
  /** Markdown for the website, with site-relative links. */
  readonly site: string;
  /** Markdown for copy, `.md` endpoints and AI exports, with absolute links. */
  readonly export: string;
}

export interface ReleaseAsset {
  readonly url: string;
  readonly sourcePath: string;
  readonly mediaType: string;
  readonly file: string;
}

export interface ReleaseFile {
  readonly path: string;
  readonly size: number;
  readonly sha256: string;
}

/**
 * Contents of `release.json`: a framework-independent description of one
 * staged release. Pages and the product index keep manifest order.
 */
export interface ReleaseManifest {
  readonly schemaVersion: typeof RELEASE_SCHEMA_VERSION;
  readonly product: string;
  readonly title: string;
  readonly description: string;
  readonly source: {
    readonly repository: string;
    readonly commit: string;
    readonly snapshot: SnapshotSource;
  };
  readonly origin: string;
  readonly navigation: readonly ReleaseNavigationNode[];
  readonly pages: readonly ReleasePage[];
  readonly assets: readonly ReleaseAsset[];
  /** Every staged file except `release.json`, with its digest. */
  readonly files: readonly ReleaseFile[];
}

export interface StagedRelease {
  readonly product: string;
  readonly commit: string;
  readonly manifest: ReleaseManifest;
  /** Bundle files by relative path, including `release.json`. */
  readonly files: ReadonlyMap<string, Uint8Array>;
}

/**
 * Renders a validated release into an in-memory bundle. Pure and
 * deterministic: the same release and origin always produce the same bytes.
 */
export function buildStagedRelease(
  release: ValidatedRelease,
  options: StageOptions,
): StagedRelease {
  const origin = normalizeOrigin(options.origin);
  const encoder = new TextEncoder();
  const files = new Map<string, Uint8Array>();
  const assetUrls = new Map(
    release.assets.map((asset) => [asset.sourcePath, asset.url]),
  );
  const assetUrl = (sourcePath: string) => {
    const url = assetUrls.get(sourcePath);
    if (!url) throw new Error(`Asset ${sourcePath} was not validated.`);
    return url;
  };

  const pages = release.pages.map((page): ReleasePage => {
    const site = `pages/site/${page.publicPath}`;
    const exported = `pages/export/${page.publicPath}`;
    const render = (mode: "site" | "export") =>
      rewriteLinks(page.source, page.links, {
        mode,
        origin,
        pageUrl: page.url,
        assetUrl,
      });

    files.set(site, encoder.encode(render("site")));
    files.set(exported, encoder.encode(render("export")));

    return {
      url: page.url,
      sourcePath: page.sourcePath,
      title: page.title,
      navigationTitle: page.navigationTitle,
      headings: page.headings.map(({ depth, text, id }) => ({ depth, text, id })),
      site,
      export: exported,
    };
  });

  const assets = release.assets.map((asset): ReleaseAsset => {
    files.set(asset.publicPath, asset.content);
    return {
      url: asset.url,
      sourcePath: asset.sourcePath,
      mediaType: asset.mediaType,
      file: asset.publicPath,
    };
  });

  const bySource = new Map(release.pages.map((page) => [page.sourcePath, page]));
  const manifest: ReleaseManifest = {
    schemaVersion: RELEASE_SCHEMA_VERSION,
    product: release.product,
    title: release.title,
    description: release.description,
    source: {
      repository: release.repository,
      commit: release.commit,
      snapshot: release.snapshot,
    },
    origin,
    navigation: release.navigation.map((node) => toReleaseNode(node, bySource)),
    pages,
    assets,
    files: [...files]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([path, content]) => ({
        path,
        size: content.byteLength,
        sha256: createHash("sha256").update(content).digest("hex"),
      })),
  };

  files.set(RELEASE_FILE, encoder.encode(`${JSON.stringify(manifest, null, 2)}\n`));

  return {
    product: release.product,
    commit: release.commit,
    manifest,
    files,
  };
}

export interface StageResult {
  /** Directory that holds the staged release. */
  readonly directory: string;
  /**
   * `created` for a new release, `unchanged` when an identical release was
   * already staged, `replaced` when the same commit was staged differently,
   * for example with another origin.
   */
  readonly status: "created" | "unchanged" | "replaced";
}

/**
 * Directory name of a staged release. Only Git snapshots match their commit
 * exactly, so previews from other sources get a suffix and never replace a
 * release staged from Git.
 */
export function stagedDirectoryName(staged: StagedRelease): string {
  const { snapshot } = staged.manifest.source;
  return snapshot === "git" ? staged.commit : `${staged.commit}.${snapshot}`;
}

/**
 * Writes a staged release to `<root>/<product>/<commit>`, or to
 * `<commit>.working-tree` for previews. The directory appears complete or
 * not at all: files go to a temporary sibling first. Staging never
 * activates a release.
 */
export async function writeStagedRelease(
  staged: StagedRelease,
  root: string,
): Promise<StageResult> {
  const productDirectory = join(root, staged.product);
  const directory = join(productDirectory, stagedDirectoryName(staged));
  const release = staged.files.get(RELEASE_FILE);
  if (!release) throw new Error(`The staged release has no ${RELEASE_FILE}.`);

  const existing = await readFile(join(directory, RELEASE_FILE)).catch(
    () => undefined,
  );
  if (existing && Buffer.from(release).equals(existing)) {
    return { directory, status: "unchanged" };
  }

  const exists = await stat(directory).then(
    () => true,
    () => false,
  );
  const temporary = join(productDirectory, `.${staged.commit}.${randomUUID()}.tmp`);
  const previous = join(productDirectory, `.${staged.commit}.${randomUUID()}.old`);
  let moved = false;

  try {
    for (const [path, content] of staged.files) {
      if (path.startsWith("/") || path.split("/").includes("..")) {
        throw new Error(`Refusing to stage a file outside the release: ${path}`);
      }
      const target = join(temporary, ...path.split("/"));
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, content);
    }

    if (exists) {
      await rename(directory, previous);
      moved = true;
      await rename(temporary, directory);
      moved = false;
      await rm(previous, { recursive: true, force: true });
      return { directory, status: "replaced" };
    }

    await rename(temporary, directory);
    return { directory, status: "created" };
  } catch (cause) {
    await rm(temporary, { recursive: true, force: true });
    // Put the earlier release back if the new one could not take its place.
    if (moved) await rename(previous, directory);
    throw cause;
  }
}

function toReleaseNode(
  node: NavigationNode,
  pages: ReadonlyMap<string, ValidatedPage>,
): ReleaseNavigationNode {
  switch (node.type) {
    case "page": {
      const page = pages.get(node.sourcePath);
      if (!page) throw new Error(`Navigation names unknown page ${node.sourcePath}.`);
      return { type: "page", title: page.navigationTitle, url: page.url };
    }
    case "group":
      return {
        type: "group",
        title: node.label,
        children: node.children.map((child) => toReleaseNode(child, pages)),
      };
    case "folder":
      return {
        type: "folder",
        title: node.label,
        path: node.path,
        children: node.children.map((child) => toReleaseNode(child, pages)),
      };
  }
}

/** Accepts an origin such as `https://docs.knotum.io` without a path. */
export function normalizeOrigin(origin: string): string {
  const url = URL.canParse(origin) ? new URL(origin) : undefined;
  const local = url?.hostname === "localhost" || url?.hostname === "127.0.0.1";

  if (
    !url ||
    !(url.protocol === "https:" || (url.protocol === "http:" && local)) ||
    url.origin !== origin.replace(/\/$/, "")
  ) {
    throw new Error(
      `"${origin}" is not a public origin. Use a form like https://docs.knotum.io without a path.`,
    );
  }

  return url.origin;
}
