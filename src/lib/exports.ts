import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * Markdown and AI exports that `pnpm product-docs import` generated, laid
 * out like their public URLs. The routes read them while the site builds
 * and serve the prerendered result.
 */
const directory = join(process.cwd(), "content", "export");

/** Public paths of all exports, such as `/sheetsmith/text-math.md`. */
export async function exportPaths(): Promise<string[]> {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });

  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => `/${join(entry.parentPath, entry.name).slice(directory.length + 1).split("\\").join("/")}`)
    .sort();
}

/** Serves one export, or answers 404 when there is none at `path`. */
export async function serveExport(path: string): Promise<Response> {
  const known = await exportPaths();
  if (!known.includes(path)) return new Response(null, { status: 404 });

  const text = await readFile(join(directory, ...path.split("/")), "utf8");
  return new Response(text, {
    headers: {
      "Content-Type": path.endsWith(".md")
        ? "text/markdown; charset=utf-8"
        : "text/plain; charset=utf-8",
    },
  });
}
