import { ProductLayout } from "@/app/_shared/product-layout";

export default function Layout({ children }: LayoutProps<"/">) {
  return <ProductLayout locale="en">{children}</ProductLayout>;
}
