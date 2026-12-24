import { productEntryUrl, source } from "@/lib/source";
import { DocsLayout } from "fumadocs-ui/layouts/docs";
import { baseOptions } from "@/lib/layout.shared";

export default function Layout({ children }: LayoutProps<"/">) {
  return (
    <DocsLayout
      tree={source.getPageTree()}
      // The product selector opens the entry page of a product.
      tabs={{
        transform: (tab, folder) => ({ ...tab, url: productEntryUrl(folder) ?? tab.url }),
      }}
      {...baseOptions()}
    >
      {children}
    </DocsLayout>
  );
}
