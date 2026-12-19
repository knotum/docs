export function resolveUrl(repositoryName: string, filePath: string): string {
  const segments = filePath.replace(/\.md$/, "").split("/");

  if (segments.at(-1) === "index") {
    segments.pop();
  }

  return `/${[repositoryName, ...segments].join("/")}`;
}
