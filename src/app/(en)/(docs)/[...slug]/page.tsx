import { Article, articleMetadata, articleParams } from "@/app/_shared/article";

type Props = PageProps<"/[...slug]">;

export function generateStaticParams() {
  return articleParams("en");
}

export async function generateMetadata({ params }: Props) {
  return articleMetadata({ locale: "en", slug: (await params).slug });
}

export default async function Page({ params }: Props) {
  return <Article locale="en" slug={(await params).slug} />;
}
