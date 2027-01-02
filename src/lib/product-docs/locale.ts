export const locales = ["en", "de"] as const;
export type Locale = (typeof locales)[number];

export function otherLocale(locale: Locale): Locale {
  return locale === "en" ? "de" : "en";
}

export function localeOf(path: string): Locale {
  return path === "/de" || path.startsWith("/de/") ? "de" : "en";
}

/** Use the same product and page segments for URLs in either language. */
export function withoutLocale(path: string): string {
  return localeOf(path) === "de" ? path.slice("/de".length) || "/" : path;
}

/** Public English paths stay unprefixed. */
export function localizedPath(locale: Locale, path: string): string {
  return locale === "de" ? `/de${path === "/" ? "" : path}` : path;
}
