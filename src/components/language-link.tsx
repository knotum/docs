import Link from "next/link";
import { otherLocale, type Locale } from "@/lib/product-docs/locale";

/** Only render a switch when this page has a counterpart at the same pin. */
export function LanguageLink({ locale, href }: { locale: Locale; href: string }) {
  const language = otherLocale(locale);
  return (
    <Link
      href={href}
      lang={language}
      hrefLang={language}
      className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-semibold hover:bg-fd-secondary"
    >
      <svg
        aria-hidden="true"
        width="15"
        height="15"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        viewBox="0 0 24 24"
      >
        <circle cx="12" cy="12" r="10" />
        <ellipse cx="12" cy="12" rx="4" ry="10" />
        <path d="M2 12h20" />
      </svg>
      {language === "de" ? "Deutsch" : "English"}
    </Link>
  );
}
