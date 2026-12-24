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
  const path = publicPath.split("/").map(encodeUrlPart).join("/");
  return `/${repositoryName}/${path}`;
}

/**
 * Percent-encodes characters that are unsafe in a URL path segment or
 * fragment, or in a Markdown link destination. Non-ASCII letters stay
 * readable. Spaces, parentheses and brackets are encoded, and so is `&`,
 * which would otherwise start a character reference in Markdown.
 */
export function encodeUrlPart(value: string): string {
  let encoded = "";
  for (const char of value) {
    encoded +=
      /^[A-Za-z0-9\-._~!$'*+,;=:@]$/.test(char) ||
      ((char.codePointAt(0) ?? 0) > 0x7f && !/[\s\p{C}\p{Z}]/u.test(char))
        ? char
        : encodeURIComponent(char).replace(
            /[!'()*]/g,
            (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
          );
  }
  return encoded;
}
