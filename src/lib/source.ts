import type { Folder } from "fumadocs-core/page-tree";
import { loader } from "fumadocs-core/source";
import { metaSchema, pageSchema } from "fumadocs-core/source/schema";
import { defineDocs } from "fumadocs-mdx/macro";
import { z } from "zod";
import { i18n } from "./i18n";
import { withoutLocale, type Locale } from "./product-docs/locale";
import { healthReport } from "./health";
import { docsRoute } from "./shared";

// `content/docs` is generated from the pinned product documentation by
// `pnpm product-docs import`. See src/lib/product-docs/render.ts for the
// frontmatter that each page carries.
const docs = defineDocs({
  dir: "content/docs",
  docs: {
    schema: pageSchema.extend({
      title: z.string(),
      navigationTitle: z.string().optional(),
      titleId: z.string(),
      source: z.object({
        repository: z.string(),
        commit: z.string(),
        path: z.string(),
      }),
    }),
  },
  meta: {
    schema: metaSchema,
  },
});

// See https://fumadocs.dev/docs/headless/source-api for more info
export const source = loader(docs.toFumadocsSource(), {
  baseUrl: docsRoute,
  i18n,
  plugins: ({ typedPlugin }) => [
    typedPlugin({
      transformPageTree: {
        // The manifest can give a page another label in the sidebar.
        file(node, file) {
          const page = file ? this.storage.read(file) : undefined;
          if (page?.format === "page" && page.data.navigationTitle) {
            node.name = page.data.navigationTitle;
          }
          return node;
        },
        // A label such as "[Beta] Guides" is text, not an icon name.
        separator(node) {
          if (typeof node.icon === "string") {
            node.name = `[${node.icon}]${typeof node.name === "string" ? node.name : ""}`;
            node.icon = undefined;
          }
          return node;
        },
      },
    }),
  ],
});

/** The products of the site: the root folders of the page tree. */
export function getProducts(locale: Locale) {
  const { products } = healthReport();
  return source.getPageTree(locale).children.flatMap((node) => {
    if (node.type !== "folder" || !node.root) return [];
    const url = productEntryUrl(node);
    if (url === undefined) return [];
    const slug = withoutLocale(url).split("/")[1];

    return [
      {
        children: node.children,
        slug,
        version: products.find((pin) => pin.repository.split("/")[1] === slug)?.version,
        name: typeof node.name === "string" ? node.name : "",
        description: typeof node.description === "string" ? node.description : undefined,
        url,
      },
    ];
  });
}

/**
 * The entry page of a product folder: `/<product>`, wherever the manifest
 * lists it. The first page of the sidebar can be another one.
 */
export function productEntryUrl(folder: Folder): string | undefined {
  const pages = [folder.index, ...folder.children].flatMap((node) =>
    node?.type === "page" ? [node.url] : [],
  );
  return pages.find((url) => /^\/[^/]+$/.test(withoutLocale(url))) ?? pages[0];
}
