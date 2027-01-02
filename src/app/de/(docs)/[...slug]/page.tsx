import { Article, articleMetadata, articleParams } from "@/app/_shared/article";

type Props = PageProps<"/de/[...slug]">;

export function generateStaticParams() {
  return articleParams("de");
}

export async function generateMetadata({ params }: Props) {
  return articleMetadata({ locale: "de", slug: (await params).slug });
}

export default async function Page({ params }: Props) {
  return <Article locale="de" slug={(await params).slug} />;
}
