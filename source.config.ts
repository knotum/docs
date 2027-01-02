import { defineConfig } from "fumadocs-mdx/config";
import { remarkProductPage } from "./src/lib/product-docs/remark-product-page.ts";

// Pages come from product repositories, where they must read the same as on
// GitHub. So the extras that give Markdown another meaning are off.
export default defineConfig({
  mdxOptions: {
    // First, so headings have their validated ids before other plugins read them.
    remarkPlugins: (plugins) => [remarkProductPage, ...plugins],
    remarkHeadingOptions: { customId: false },
    remarkCodeTabOptions: false,
    remarkNpmOptions: false,
    rehypeCodeOptions: {
      // The default dark theme renders comments too dimly on navy.
      themes: { light: "github-light", dark: "github-dark-default" },
      fallbackLanguage: "text",
      tab: false,
      // A code example is shown as written: no comment in it and no word
      // after the language of its fence changes how it is displayed.
      transformers: [],
      parseMetaString: () => ({}),
    },
  },
});
