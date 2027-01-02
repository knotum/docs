import { ProductLayout } from "@/app/_shared/product-layout";

export default function Layout({ children }: LayoutProps<"/de">) {
  return <ProductLayout locale="de">{children}</ProductLayout>;
}
