import type { Folder, Item } from "fumadocs-core/page-tree";
import Image from "next/image";
import Link from "next/link";
import { ProductLabel } from "@/components/product-label";
import { appName } from "@/lib/shared";
import { getProducts } from "@/lib/source";
import worksheet from "./worksheet.svg";

export const metadata = {
  title: appName,
  description:
    "Guides and reference for Knotum products. Learn to build printable worksheets with Sheetsmith.",
};

const topicIcons: Record<string, React.ReactNode> = {
  Lessons: <path d="M12 6C9 4 5 4 2 5v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1Zm0 0v14" />,
  Authoring: <path d="m15 5 4 4M4 16 17 3a2.83 2.83 0 0 1 4 4L8 20l-5 1ZM13 21h8" />,
  Reference: <path d="m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16" />,
};

function Arrow() {
  return (
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4 12h16m-7-7 7 7-7 7" />
    </svg>
  );
}

// A manifest group becomes a separator followed by its pages in the sidebar.
function topics(children: Folder["children"]) {
  const groups: { title: string; links: Item[] }[] = [];
  for (const child of children) {
    if (child.type === "separator" && typeof child.name === "string") {
      groups.push({ title: child.name, links: [] });
    } else if (child.type === "page") {
      groups.at(-1)?.links.push(child);
    }
  }
  return groups.filter((group) => group.links.length);
}

type Product = ReturnType<typeof getProducts>[number];

function Sheetsmith({ product }: { product: Product }) {
  const install = product.children.find(
    (item): item is Item => item.type === "page" && item.url === "/sheetsmith/install",
  );

  return (
    <>
      <section className="grid items-center gap-6 py-10 md:grid-cols-[1.05fr_1fr] lg:py-14">
        <div>
          <ProductLabel name={product.name} version={product.version} />
          <h1 className="mt-5 text-[min(11.25vw,4rem)] md:text-[min(6.1vw,5.25rem)] leading-[1.02] font-extrabold tracking-[-0.05em]">
            From YAML to
            <br />
            <span className="relative text-[#ef5632] dark:text-(--coral)">
              worksheets
              <svg
                aria-hidden="true"
                viewBox="0 0 200 22"
                preserveAspectRatio="none"
                className="absolute -bottom-[0.15em] left-0 h-[0.38em] w-full"
              >
                <path
                  d="M4 14C46 5 150 4 196 12"
                  stroke="currentColor"
                  strokeWidth="4"
                  fill="none"
                  strokeLinecap="round"
                />
              </svg>
            </span>
            .
          </h1>
          <p className="mt-7 max-w-[25em] text-lg leading-relaxed text-fd-muted-foreground lg:text-xl">
            Write your exercises once. Sheetsmith turns them into printable worksheets, worked
            solutions and answer keys.
          </p>
          <div className="mt-7 flex flex-wrap gap-3 font-bold max-[380px]:text-sm">
            <Link
              href={product.url}
              className="inline-flex items-center gap-3 rounded-full bg-fd-foreground px-3 py-3 min-[380px]:px-6 text-fd-background transition-colors hover:bg-fd-primary hover:text-fd-primary-foreground"
            >
              Get started <Arrow />
            </Link>
            {install && (
              <Link
                href={install.url}
                className="rounded-full border border-fd-foreground/25 px-3 py-3 min-[380px]:px-6 transition-colors hover:bg-fd-secondary"
              >
                Installation
              </Link>
            )}
          </div>
        </div>
        <Image
          src={worksheet}
          alt=""
          unoptimized
          loading="eager"
          className="mx-auto w-full max-w-[32rem]"
        />
      </section>

      <TopicCards items={product.children} />
    </>
  );
}

function TopicCards({ items }: { items: Folder["children"] }) {
  const groups = topics(items);
  if (!groups.length) return null;
  return (
    <section className="border-t py-9">
      <h2 className="mb-5 text-3xl font-bold">Explore the docs</h2>
      <div className="grid gap-5 md:grid-cols-3">
        {groups.map(({ title, links }) => (
          <div
            key={links[0]?.url}
            className="rounded-3xl border bg-fd-card p-6 shadow-[0_8px_24px_-16px_#13283f30]"
          >
            <h3 className="mb-4 flex items-center gap-3 text-2xl font-bold">
              <span className="flex size-11 items-center justify-center rounded-2xl bg-(--coral)/15 text-fd-primary">
                <svg
                  aria-hidden="true"
                  width="22"
                  height="22"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  {Object.hasOwn(topicIcons, title) ? topicIcons[title] : topicIcons.Lessons}
                </svg>
              </span>
              {title}
            </h3>
            <ul className="divide-y">
              {links.map((link) => (
                <li key={link.url}>
                  <Link
                    href={link.url}
                    className="flex items-center justify-between gap-2 py-2.5 font-medium text-fd-muted-foreground hover:text-fd-primary"
                  >
                    {link.name} <Arrow />
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

export default function HomePage() {
  const products = getProducts();
  const sheetsmith = products.find((product) => product.url === "/sheetsmith");
  const others = products.filter((product) => product !== sheetsmith);

  return (
    <div className="mx-auto w-full max-w-(--fd-layout-width) px-5 pb-10">
      {sheetsmith ? (
        <Sheetsmith product={sheetsmith} />
      ) : (
        <h1 className="my-10 text-5xl font-bold">{appName}</h1>
      )}
      {others.length > 0 && (
        <section className="border-t py-9">
          <h2 className="mb-5 text-3xl font-bold">{sheetsmith ? "Other products" : "Products"}</h2>
          <div className="grid gap-5 md:grid-cols-3">
            {others.map((product) => (
              <Link
                key={product.url}
                href={product.url}
                className="rounded-3xl border bg-fd-card p-6 hover:border-fd-primary"
              >
                <h3 className="text-2xl font-bold">{product.name}</h3>
                <p className="mt-2 text-fd-muted-foreground">{product.description}</p>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
