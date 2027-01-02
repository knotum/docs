import type { Locale } from "@/lib/product-docs/locale";
import { productEntryUrl, source } from "@/lib/source";
import { DocsLayout } from "fumadocs-ui/layouts/docs";
import { baseOptions } from "@/lib/layout.shared";

export function ProductLayout({ children, locale }: { children: React.ReactNode; locale: Locale }) {
  return (
    <DocsLayout
      tree={source.getPageTree(locale)}
      // The product selector opens the entry page of a product.
      tabs={{
        transform: (tab, folder) => ({ ...tab, url: productEntryUrl(folder) ?? tab.url }),
      }}
      {...baseOptions(locale)}
    >
      {children}
    </DocsLayout>
  );
}
