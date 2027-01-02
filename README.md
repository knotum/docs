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

`pnpm dev` first imports the pinned product documentation, which needs Git
and access to github.com the first time.

Open the [English](http://localhost:3000) or [German](http://localhost:3000/de)
home page. Both link to the first Sheetsmith worksheet, installation,
topic guides and any other pinned products. Each guide offers a language
switch when the pinned release contains both versions.

## Edit a page

The pages are not in this repository. Each product keeps its guides in
`docs/public/` of its own repository, and the import generates this site's
pages, navigation, search index, Markdown and AI exports from the pinned
commit. The generated files in `content/` and `public/*/assets/` are ignored
by Git and replaced by every import, so do not edit them.

Edit English guides in the product repository's `docs/public/` and German
guides under `docs/public/de/` at matching paths. Both languages use the
same page list. To preview changes before a release,
[build with a local commit](#build-with-a-local-commit).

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
Site configuration belongs in this repository.
[The specification](docs/specs/product-documentation.md) describes what a
product repository provides and how the site publishes it.
See the [English and German guide](docs/specs/internationalization.md)
for the manifest format, language links and how to verify both versions.

## Pin a product

[product-docs.json](product-docs.json) pins one commit per product, plus its
version once the product has published a release:

```json
{
  "products": [
    {
      "repository": "knotum/sheetsmith",
      "commit": "<full commit SHA>",
      "version": "0.1.0"
    }
  ]
}
```

`pnpm build` and `pnpm dev` first fetch each pinned commit from GitHub,
validate its documentation and generate the site's files from it. A commit
that cannot be fetched or any error in the documentation fails the build,
and the files of the last valid import stay as they are. Warnings are
printed and do not fail it. Run that step alone with:

```sh
pnpm product-docs import
```

Add `--check` to validate without writing anything.

To publish other documentation, change the commit in a pull request. To
return to an earlier state, revert that change.

Fetched commits are cached in `.cache/product-docs/`, which Git ignores, and
a commit in the cache is not fetched again. The cache only saves time, so
delete it whenever you like.

### Pin a release

When a product publishes a release, its release workflow notifies this
repository, and the workflow [Pin product release](.github/workflows/pin-product.yml)
opens a pull request that pins the release from the branch `pin-<product>`.
A newer release updates that pull request, so each product has one at most.
The workflow owns that branch: it replaces the branch with one commit on top
of `main`, so do not commit to it by hand. CI builds the site with the
new pin on it, and merging it publishes the release with the next deployment.

The workflow trusts nothing in the notice. It asks GitHub whether the tag
`v<version>` of the product points at the named commit and whether that
commit is on the default branch, and it refuses products that
`product-docs.json` does not list. It changes nothing for the pinned release
or an older one.

To start it by hand, run the workflow on GitHub with the repository, the
version and the commit of the release. To verify a release and see the pin
it leads to, without changing anything on GitHub:

```sh
node src/lib/product-docs/pin-cli.ts --dry-run \
  --repository knotum/sheetsmith --version 0.1.0 --commit <full commit SHA>
```

The dry run compares with the local `product-docs.json` and does not look at
an open pin pull request.

### Build with a local commit

To try a commit that is not pushed, commit it in a local clone, set its SHA
in `product-docs.json` and name the clone as the source:

```sh
PRODUCT_DOCS_SOURCES=knotum/sheetsmith=../sheetsmith pnpm dev
```

`pnpm build` takes the same variable.

Do not commit that pin: CI and the deployment fetch from GitHub. Commits
from a local source are cached apart from those from GitHub, so a build
without the source fails for a commit that GitHub does not have.

## Run the container image

The deployment builds the [Dockerfile](Dockerfile) and runs the image. The
image build imports the pinned documentation, so it needs access to
github.com and fails when the import fails.

```sh
docker build --tag knotum-docs .
docker run --rm --publish 3000:3000 knotum-docs
```

The server listens on port 3000. `GET /health` answers with `status` and, for
each product, its `repository`, `commit` and `version`:

```json
{
  "status": "ok",
  "products": [
    {
      "repository": "knotum/sheetsmith",
      "commit": "<full commit SHA>",
      "version": null
    }
  ]
}
```

`version` is `null` until the product has published a release. To check that
a running site serves what `product-docs.json` pins, including every page
and export, run:

```sh
node scripts/check-site.mjs http://localhost:3000
```

CI builds the image and runs this check on every pull request.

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
