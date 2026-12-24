import Link from "next/link";
import { appName } from "@/lib/shared";
import { getProducts } from "@/lib/source";

export default function HomePage() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-8 px-6">
      <div className="text-center">
        <h1 className="text-4xl font-bold">{appName}</h1>
        <p className="mt-3 text-fd-muted-foreground">
          Explore the documentation for Knotum products.
        </p>
      </div>

      <div className="grid w-full max-w-2xl gap-4 sm:grid-cols-2">
        {getProducts().map((product) => (
          <Link
            key={product.url}
            href={product.url}
            className="rounded-xl border bg-fd-card p-6 transition-colors hover:bg-fd-accent"
          >
            <h2 className="text-lg font-semibold">{product.name}</h2>
            <p className="mt-2 text-sm text-fd-muted-foreground">
              {product.description}
            </p>
          </Link>
        ))}
      </div>
    </main>
  );
}
