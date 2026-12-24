export function resolveUrl(repositoryName: string, filePath: string): string {
  const segments = filePath.replace(/\.md$/, "").split("/");

  if (segments.at(-1) === "index") {
    segments.pop();
  }

  return `/${[repositoryName, ...segments].join("/")}`;
}

/**
 * Maps a published asset to its public URL. `publicPath` is relative to the
 * public directory, for example `assets/plot.png`.
 */
export function resolveAssetUrl(
  repositoryName: string,
  publicPath: string,
): string {
  return `/${repositoryName}/${publicPath}`;
}
