import { createGetUrl } from "fumadocs-core/source";

export const appName = "Knotum Docs";
export const appUrl = "https://docs.knotum.io";
export const docsRoute = "";
export const docsImageRoute = "/og/docs";

export const gitConfig = {
  user: "knotum",
  repo: "docs",
  branch: "main",
};

const getImageUrl = createGetUrl(docsImageRoute);

export function getPageImageUrl(page: { slugs: string[]; locale?: string }) {
  const segments = [...page.slugs, "image.png"];

  return { segments, url: getImageUrl(segments, page.locale) };
}
