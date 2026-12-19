# Knotum Docs

The documentation site for Knotum products and APIs, built with
[Fumadocs](https://fumadocs.dev) and [Next.js](https://nextjs.org).

## Quickstart

With Node.js and pnpm installed, run the following commands from
the repository root:

```sh
pnpm install
pnpm dev
```

Open [localhost:3000](http://localhost:3000).
You should see the documentation home page.

## Edit a page

Open [content/docs/sheetsmith/index.md](content/docs/sheetsmith/index.md) and change
the title in the frontmatter:

```yaml
title: My first documentation page
```

Save the file and check the updated title in both the page heading
and the sidebar.

See the [Fumadocs writing guide](https://fumadocs.dev/docs/next/markdown)
to learn more about writing pages.

## Content

Each product repository is the source of truth for its user documentation.
Shared pages and site configuration belong in this repository.

## Product documentation importer

`src/lib/product-docs/` validates and stages product documentation as
described in [the specification](docs/specs/product-documentation.md).
It does not depend on Next.js or Fumadocs. Validation reads a repository
at one commit and writes nothing. Staging writes a release bundle to a
local directory and never activates it.

Check a product repository that contains `docs/public/manifest.json` at
its current commit:

```sh
pnpm product-docs validate ../sheetsmith
```

Stage another commit to the ignored `.product-docs/staging` directory:

```sh
pnpm product-docs stage ../sheetsmith --commit <sha>
```

Try it with the synthetic test product, which is not a Git repository:

```sh
pnpm product-docs validate tests/product-docs/fixtures/gadgets \
  --working-tree --repository knotum/gadgets \
  --commit 0123456789abcdef0123456789abcdef01234567
```

Run `pnpm product-docs --help` for all options. The command exits with
status 1 when the documentation is invalid.

## Contributing

Feedback, corrections, and improvements are welcome.
Feel free to open an issue or submit a pull request.
