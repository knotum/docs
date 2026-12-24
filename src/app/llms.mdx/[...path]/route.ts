import { exportPaths, serveExport } from "@/lib/exports";

export const revalidate = false;
// other paths are 404s, never cached responses
export const dynamicParams = false;

export async function GET(_req: Request, { params }: RouteContext<"/llms.mdx/[...path]">) {
  const { path } = await params;
  return serveExport(`/${path.join("/")}`);
}

export async function generateStaticParams() {
  const paths = await exportPaths();

  return paths
    // `/llms.txt` and `/llms-full.txt` have their own routes
    .filter((path) => !/^\/llms(-full)?\.txt$/.test(path))
    .map((path) => ({ path: path.slice(1).split("/") }));
}
