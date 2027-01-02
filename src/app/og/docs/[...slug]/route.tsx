import { source } from "@/lib/source";
import { notFound } from "next/navigation";
import { generateOGImage } from "fumadocs-ui/og";
import { appName, getPageImageUrl } from "@/lib/shared";

export const revalidate = false;

export async function GET(_req: Request, { params }: RouteContext<"/og/docs/[...slug]">) {
  const { slug } = await params;
  const german = slug[0] === "de";
  const page = source.getPage(slug.slice(german ? 1 : 0, -1), german ? "de" : "en");
  if (!page) notFound();

  // A title comes from a product repository. The renderer cannot draw every
  // script and loads glyphs it lacks from other hosts, so a title it fails
  // on gets the image of the site instead of a failed build.
  for (const title of [page.data.title, appName]) {
    try {
      const image = generateOGImage({
        title,
        description: title === appName ? undefined : page.data.description,
        site: appName,
        primaryColor: "#ff6a45",
        primaryTextColor: "#faf6f0",
      });
      // The image is drawn while the body is read.
      return new Response(await image.arrayBuffer(), { headers: image.headers });
    } catch (cause) {
      if (title === appName) throw cause;
    }
  }
  notFound();
}

export function generateStaticParams() {
  return source.getPages().map((page) => ({
    slug: getPageImageUrl(page).segments,
  }));
}
