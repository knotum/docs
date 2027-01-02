import { SiteLayout } from "@/app/_shared/site-layout";

export { metadata } from "@/app/_shared/site-layout";

export default function Layout({ children }: LayoutProps<"/de">) {
  return <SiteLayout locale="de">{children}</SiteLayout>;
}
