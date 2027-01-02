import { HomeLayout } from "fumadocs-ui/layouts/home";
import { LanguageLink } from "@/components/language-link";
import { localizedPath, otherLocale, type Locale } from "@/lib/product-docs/locale";
import { baseOptions } from "@/lib/layout.shared";

export function LandingLayout({ children, locale }: { children: React.ReactNode; locale: Locale }) {
  const options = baseOptions(locale);
  return (
    <HomeLayout
      className="[--fd-layout-width:1180px]"
      {...options}
      nav={{
        ...options.nav,
        children: (
          <span className="ms-2 sm:ms-5">
            <LanguageLink locale={locale} href={localizedPath(otherLocale(locale), "/")} />
          </span>
        ),
      }}
    >
      {children}
    </HomeLayout>
  );
}
