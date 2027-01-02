/**
 * Platform-owned publication rules for product documentation.
 * See docs/specs/product-documentation.md.
 */

/** Directory in the product repository that holds publishable pages. */
export const PUBLIC_DIRECTORY = "docs/public";

/** Manifest that selects and orders the published pages. */
export const MANIFEST_PATH = `${PUBLIC_DIRECTORY}/manifest.json`;

/** The only directory whose files may be published as assets. */
export const ASSETS_DIRECTORY = `${PUBLIC_DIRECTORY}/assets`;

/** Extension that marks a Markdown page. */
export const PAGE_EXTENSION = ".md";

/**
 * Allowed file and folder names in public URLs: lowercase letters and digits,
 * optionally separated by `.`, `-` or `_`.
 */
export const PATH_SEGMENT_PATTERN = /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/;

/** Product URL prefixes derived from repository names. */
export const PRODUCT_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Top-level site routes that a product prefix must not shadow. */
export const RESERVED_PRODUCT_SLUGS: readonly string[] = ["og", "health", "en", "de"];

/** Deepest nesting of folder entries in a manifest. */
export const MAX_MANIFEST_DEPTH = 10;

/** Platform endpoints that no page may claim. */
export const RESERVED_URL_PATHS: readonly string[] = ["/api/search"];

/** Product export files served below each product prefix. */
export const PRODUCT_EXPORT_FILES: readonly string[] = [
  "llms.txt",
  "llms-full.txt",
];

/**
 * Suffixes that address a Markdown or text representation of a page, such as
 * `/sheetsmith/text-math.md`. Page URLs must not end with them.
 */
export const RESERVED_URL_SUFFIXES: readonly string[] = [".md", ".mdx", ".txt"];
