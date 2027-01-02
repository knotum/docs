import { LanguageLink } from "@/components/language-link";
import { otherLocale, type Locale } from "@/lib/product-docs/locale";
import { ProductLabel } from "@/components/product-label";
import { getProducts, source } from "@/lib/source";
import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
  MarkdownCopyButton,
  ViewOptionsPopover,
} from "fumadocs-ui/layouts/docs/page";
import { notFound } from "next/navigation";
import { getMDXComponents } from "@/components/mdx";
import type { Metadata } from "next";
import { getPageImageUrl } from "@/lib/shared";
import { githubUrl } from "@/lib/product-docs/links";

type ArticleProps = { slug: string[]; locale: Locale };

function articlePages({ slug, locale }: ArticleProps) {
  const page = source.getPage(slug, locale);
  if (!page) notFound();
  const other = source.getPage(slug, otherLocale(locale));
  return { page, other };
}

export async function Article({ slug, locale }: ArticleProps) {
  const { page, other } = articlePages({ slug, locale });

  const { body: MDX, toc } = await page.data.load();
  const product = getProducts(locale).find((item) => item.slug === slug[0]);
  const markdownUrl = `${page.url}.md`;
  const { repository, commit, path } = page.data.source;

  return (
    <DocsPage toc={toc} full={page.data.full}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {product && <ProductLabel name={product.name} version={product.version} />}
        {other && <LanguageLink locale={locale} href={other.url} />}
      </div>
      {/* The import removes the H1 from the body and keeps its anchor here. */}
      <DocsTitle id={page.data.titleId || undefined}>{page.data.title}</DocsTitle>
      <DocsDescription className="mb-0">{page.data.description}</DocsDescription>
      <div className="flex flex-wrap gap-2 items-center border-b pb-6">
        <MarkdownCopyButton markdownUrl={markdownUrl} />
        <ViewOptionsPopover
          markdownUrl={markdownUrl}
          githubUrl={githubUrl(repository, commit, path)}
        />
      </div>
      <DocsBody>
        <MDX components={getMDXComponents()} />
      </DocsBody>
    </DocsPage>
  );
}

export function articleParams(locale: Locale) {
  return source.getPages(locale).map(({ slugs }) => ({ slug: slugs }));
}

export function articleMetadata({ slug, locale }: ArticleProps): Metadata {
  const { page, other } = articlePages({ slug, locale });

  return {
    title: page.data.title,
    description: page.data.description,
    alternates: {
      canonical: page.url,
      languages: other ? { [locale]: page.url, [otherLocale(locale)]: other.url } : undefined,
    },
    openGraph: {
      images: getPageImageUrl(page).url,
    },
  };
}
