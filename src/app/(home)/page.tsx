import Link from "next/link";
import { appName } from "@/lib/shared";

export default function HomePage() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-8 px-6">
      <div className="text-center">
        <h1 className="text-4xl font-bold">{appName}</h1>
        <p className="mt-3 text-fd-muted-foreground">
          Explore the documentation for Knotum products and APIs.
        </p>
      </div>

      <div className="grid w-full max-w-2xl gap-4 sm:grid-cols-2">
        <Link
          href="/sheetsmith"
          className="rounded-xl border bg-fd-card p-6 transition-colors hover:bg-fd-accent"
        >
          <h2 className="text-lg font-semibold">Sheetsmith</h2>
          <p className="mt-2 text-sm text-fd-muted-foreground">
            Create printable worksheets from YAML.
          </p>
        </Link>

        <Link
          href="/api"
          className="rounded-xl border bg-fd-card p-6 transition-colors hover:bg-fd-accent"
        >
          <h2 className="text-lg font-semibold">API</h2>
          <p className="mt-2 text-sm text-fd-muted-foreground">
            Explore the Knotum API.
          </p>
        </Link>
      </div>
    </main>
  );
}
