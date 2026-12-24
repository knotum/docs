# Knotum Docs

The documentation site for Knotum products and APIs, built with
[Fumadocs](https://fumadocs.dev) and [Next.js](https://nextjs.org).

## Quickstart

With Node.js 26 and pnpm installed, run the following commands from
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

## Checks

Run the checks before you push. CI runs the same four commands on every
pull request and on `main`.

```sh
pnpm lint
pnpm types:check
pnpm test
pnpm build
```

## Content

Each product repository is the source of truth for its user documentation.
Shared pages and site configuration belong in this repository.

## Check a product's documentation

`src/lib/product-docs/` validates product documentation against
[the specification](docs/specs/product-documentation.md). It does not depend
on Next.js or Fumadocs.

Check a local clone of a product repository that contains
`docs/public/manifest.json`:

```sh
pnpm product-docs validate ../sheetsmith
```

The command reads the files of the latest commit, not the working tree, and
writes nothing. It lists the pages it would publish, or each finding with its
file and position. It exits with status 1 when the documentation is invalid.
Pass `--commit <rev>` to check another commit and `--help` for all options.

## Contributing

Feedback, corrections, and improvements are welcome.
Feel free to open an issue or submit a pull request.
