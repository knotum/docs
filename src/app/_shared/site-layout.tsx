import { RootProvider } from "fumadocs-ui/provider/next";
import "../global.css";
import { i18nProvider } from "fumadocs-ui/i18n";
import { translations } from "@/lib/i18n";
import { source } from "@/lib/source";
import type { Locale } from "@/lib/product-docs/locale";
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

export function SiteLayout({ children, locale }: { children: React.ReactNode; locale: Locale }) {
  // The page supplies a direct language link only for available translations.
  const provider = i18nProvider(translations, locale);
  // A German landing page can link to an English-only release. Keep search
  // useful on that page and label the language of the results.
  const englishOnly = locale === "de" && source.getPages(locale).length === 0;
  if (englishOnly) {
    provider.locale = "en";
    provider.translations = {
      ...provider.translations,
      "Search(search trigger)": "Suche (EN)",
      "Search(search dialog)": "Auf Englisch suchen",
    };
  }
  return (
    <html
      lang={locale}
      className={`${heading.variable} ${body.className}`}
      suppressHydrationWarning
    >
      <body className="flex flex-col min-h-screen">
        <RootProvider i18n={{ ...provider, locales: [] }}>{children}</RootProvider>
      </body>
    </html>
  );
}
