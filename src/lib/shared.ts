import { createGetUrl } from "fumadocs-core/source";
import { SITE_NAME, SITE_ORIGIN } from "./product-docs/site-url";

export const appName = SITE_NAME;
export const appUrl = SITE_ORIGIN;
export const docsRoute = "";
export const docsImageRoute = "/og/docs";

export const gitConfig = {
  user: "knotum",
  repo: "docs",
  branch: "main",
};

const getImageUrl = createGetUrl(docsImageRoute);

export function getPageImageUrl(page: { slugs: string[]; locale?: string }) {
  const segments = [...(page.locale === "de" ? ["de"] : []), ...page.slugs, "image.png"];

  return { segments, url: getImageUrl(segments) };
}
