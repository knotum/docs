import { RootProvider } from "fumadocs-ui/provider/next";
import "./global.css";
import { Bricolage_Grotesque, Hanken_Grotesk } from "next/font/google";
import type { Metadata } from "next";
import { appUrl } from "@/lib/shared";

const heading = Bricolage_Grotesque({
  subsets: ["latin"],
  variable: "--font-bricolage",
});

const body = Hanken_Grotesk({
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL(appUrl),
};

export default function Layout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${heading.variable} ${body.className}`} suppressHydrationWarning>
      <body className="flex flex-col min-h-screen">
        <RootProvider>{children}</RootProvider>
      </body>
    </html>
  );
}
