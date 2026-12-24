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

## Contributing

Feedback, corrections, and improvements are welcome.
Feel free to open an issue or submit a pull request.
