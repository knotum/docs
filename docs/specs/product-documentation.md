# Product documentation manifest and publication

Status: Accepted for the Sheetsmith pilot. Amended on 2026-12-24: the site
imports product documentation during its build. See [Delivery](#delivery).

Each product owns its public documentation in `docs/public/`. A single
`docs/public/manifest.json` selects the pages to publish and orders the
navigation. File paths determine public URLs. Moving a page between visual
groups keeps its URL stable.

The pilot covers portable Markdown from public product repositories. The
examples use the `docs/public/` layout, which Sheetsmith adopts for the
pilot. Generated API reference pages are outside the scope of this manifest.

## Sheetsmith example

Place this manifest beside the five Markdown files in the product repository.

```json
{
  "title": "Sheetsmith",
  "description": "Create printable worksheets from YAML.",
  "pages": [
    {
      "page": "index.md",
      "title": "Getting started"
    },
    {
      "group": "Authoring",
      "pages": ["authoring.md", "text-math.md", "figures.md"]
    },
    {
      "group": "Reference",
      "pages": ["commands.md"]
    }
  ]
}
```

The product selector shows **Sheetsmith**. The first sidebar link reads
**Getting started** and opens `/sheetsmith`. The page keeps its original
heading, **Build your first worksheet**. The **Authoring** group contains
three links, starting with `/sheetsmith/authoring`.

## Navigation and URLs

The manifest provides the product `title`, a short `description` and an ordered
`pages` array. The platform derives the URL prefix from the repository name
and maps the manifest to a Fumadocs root folder. Product repositories need
no Fumadocs metadata files or frontmatter.

An optional `de` object enables [German guides](internationalization.md).
It supplies a required `description` and optional `labels` for the navigation.
The same `pages` array selects files at matching paths under `docs/public/de/`.
The German entry page is required when the product opts in. Other translations
appear when present. Both languages share one release pin and one assets
directory.

| Entry in `pages`                                            | Navigation                         | Path resolution                   |
| ----------------------------------------------------------- | ---------------------------------- | --------------------------------- |
| `"commands.md"`                                             | Use the first H1 as the label      | Resolve in the current folder     |
| `{ "page": "index.md", "title": "Getting started" }`        | Override only the navigation label | Resolve in the current folder     |
| `{ "group": "Reference", "pages": [...] }`                  | Show a section label               | Keep the current folder           |
| `{ "folder": "guides", "title": "Guides", "pages": [...] }` | Show a collapsible folder          | Resolve children inside `guides/` |

Start at `docs/public/`. Preserve array order at every level. Folders can
contain pages, groups and further folders. A visual group contains only
page entries. Use folders for deeper navigation.

Use the first H1 as the page title and render it once in HTML and Markdown.
A navigation label only changes the sidebar link. Reject a page without
a title, even when the manifest supplies a navigation label.

Remove the `.md` extension from page URLs. An `index.md` page maps to its
parent URL. Include the product's `index.md` in the manifest as its entry point.
Reserve `en` and `de` as top-level language prefixes. English URLs stay
unprefixed. German URLs start with `/de/`, such as `/de/sheetsmith/commands`.

### Nested folder example

This alternative entry assumes the files live under `docs/public/guides/`.

```json
{
  "folder": "guides",
  "title": "Guides",
  "pages": [
    "index.md",
    {
      "folder": "printing",
      "title": "Printing",
      "pages": ["copies.md"]
    }
  ]
}
```

The two pages resolve to `/sheetsmith/guides` and
`/sheetsmith/guides/printing/copies`. Renaming the display title keeps both
URLs intact. Moving the files changes their URLs.

## Publication boundary

Only listed Markdown pages under `docs/public/` are eligible for publication.
Apply the same selection to navigation, search, Markdown and AI exports.
Reject manifest entries outside the public directory, missing pages and
duplicate URLs before the build publishes anything. Check the final URLs after
resolving `index.md`. For example, `guides.md` and `guides/index.md` both
claim `/sheetsmith/guides`. Reject collisions with platform endpoints such
as `/api/search` and product export paths. A link to an unlisted Markdown
file never adds its contents to the site, search or AI exports.

## Assets

Publish only files under `docs/public/assets/` that a listed page references
in a Markdown link or image. Ignore unused files. Authors do not maintain a
second list in the manifest.

| Use | Supported formats |
| --- | --- |
| Inline images and downloads | PNG, JPEG (`.jpg`, `.jpeg`), WebP |
| Inline images and downloads after sanitization | SVG |
| Downloads only | PDF, YAML (`.yaml`, `.yml`), JSON, CSV, TXT |

The platform owns the format allowlist and size limits. Check the extension,
file contents and size before publication. Reject missing, unsupported or
oversized assets and invalid uses such as an embedded PDF. Reject SVG until
the importer can sanitize it. ZIP archives are outside the pilot.
Never fetch external assets automatically.

## Resolving links at the pinned commit

Keep relative Markdown links in the product repository. Resolve them against
the directory of the referring file at the exact commit being imported.
Resolve fragment-only links against the current page. Preserve fragments and
validate internal anchors against the destination headings. Apply the same
rules to inline and reference-style links. Leave code examples intact.

| Target | Website behavior |
| --- | --- |
| Listed page | Link to its public product URL |
| File under `docs/public/assets/` | Apply the asset rules and link to the published asset |
| Ordinary link to any other existing file in the same public repository | Link to its GitHub file view at the full commit SHA |
| External HTTPS URL | Keep the original URL |
| Missing file, unresolved internal anchor or path escaping the repository | Reject the import |

For example, from `docs/public/index.md` in Sheetsmith:

- `text-math.md#formulas` becomes `/sheetsmith/text-math#formulas`.
- `../../README.md#quickstart` becomes `https://github.com/knotum/sheetsmith/blob/<commit>/README.md#quickstart`.
- `../dev/architecture.md#student-output` becomes `https://github.com/knotum/sheetsmith/blob/<commit>/docs/dev/architecture.md#student-output`.

The pilot allows these GitHub links for public repositories, including links
to schemas, fixtures and developer guides. Check that the target exists at
the pinned commit. Never fall back to a branch or use a GitHub link to
bypass asset validation. Revisit this policy after reviewing the pilot.

## Links in Markdown and AI exports

Use the same public page URL for readers and agents. Build absolute URLs
from the site's configured public origin (`appUrl`). Keep the original
relative links in the product repository.

| Output | Destination for the same formula guide |
| --- | --- |
| Product Markdown | `text-math.md#formulas` |
| Website | `/sheetsmith/text-math#formulas` |
| Copy Markdown, single-page Markdown and full-text exports | `https://docs.knotum.io/sheetsmith/text-math#formulas` |

Use absolute URLs for links within a page too. For example, `#formulas` on
the formula guide resolves to the same absolute URL shown above. This keeps
the link unambiguous when multiple pages share a heading in a full-text export.
Use absolute published asset URLs for images and downloads. Keep pinned
GitHub links and external HTTPS links intact.

Reference-style links keep their labels. Reject an import in which two pages
in the same language define the same label with different destinations,
because a reader of a full-text export follows the first definition for both
pages. Each language has its own product and site exports. German indexes and
full texts live under `/de/` and include only published German pages.

Apply these rules to all product and site exports.

- `/llms.txt` links to product indexes such as
  `https://docs.knotum.io/sheetsmith/llms.txt`.
- Each product index links to its full text and lists its pages in manifest
  order using absolute public URLs. For example, the Sheetsmith index links
  to `https://docs.knotum.io/sheetsmith/llms-full.txt` and lists
  `https://docs.knotum.io/sheetsmith` as its first page.
- Product and global `llms-full.txt` identify each included page by its
  absolute public URL. A product export includes only that product's pages.

Page links omit the `.md` suffix. Browsers receive HTML by default. Clients
can request Markdown at the same URL with `Accept: text/markdown`. Explicit
endpoints such as `/sheetsmith/text-math.md` remain available. Copy Markdown,
the explicit endpoint and the negotiated response must agree on page content
and link targets. Verify that shared caches distinguish the two representations
before enabling caching in production.

## Documentation quality

Product repositories own accuracy and usability. The shared workflows
coordinate checks. Knotum Docs enforces the technical publication boundary
in every build.

1. **Pull request checks.** Validate Markdown structure, the manifest, links,
   anchors, assets and URL uniqueness. Where possible, run complete examples
   with the product toolchain and compare the results with the documented
   output. For Sheetsmith, check YAML examples and render worksheets.
2. **Independent review.** A separate review agent compares user-visible
   changes with the product's writing guide and existing documentation,
   including when a pull request changes no documentation. Check for missing
   instructions, incorrect claims, unnecessary duplication and details that
   belong in developer guides. Ask whether a new reader can complete the task
   and recognize success.
3. **Release review.** Review the selected pages together for contradictions,
   stale examples, inconsistent terms, oversized pages and gaps in navigation.
   Report actionable findings with affected pages, evidence and suggested
   corrections. Identify any checks that could not run.

Keep editorial findings separate from deterministic import failures.
Maintainers can focus on exceptions, consequential decisions and spot checks.

## Delivery

The documentation site imports product documentation while it builds. It has
no webhook endpoint, no persistent storage and no step that activates content
in a running site. The pins in this repository determine the content of a
deployment. A pin is reviewed like any other change and reverting it restores
the previous documentation.

### Pins

`product-docs.json` in this repository pins one commit per product. It adds
the version once the product has published a release.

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

Only listed products are imported. Adding a product is a reviewed change to
this file. Use a full commit SHA. Never pin a branch or a tag name.

### Build

Every build fetches each pinned commit from the public product repository and
validates it against this specification. It generates the pages, navigation,
search index, Markdown and AI exports from that one import, so they always
describe the same commit. Keep imported content out of this repository's Git
history.

A commit that cannot be fetched or any validation error fails the build. Report
each finding with its file and position where it has one. Never publish a
partial import. The default branch is deployed from the repository's
Dockerfile. A failed build produces no image, so the running site keeps
serving its content.

`GET /health` answers with `status` and, for each product, its `repository`,
`commit` and `version`. Compare it with `product-docs.json` to see what a
deployment serves.

### Releases

1. The product publishes a release. Its tag is `v` followed by the version,
   such as `v0.1.0`, and points at a commit on the default branch.
2. The product's release workflow notifies this repository with a
   `repository_dispatch` event of type `product-release`. The payload names
   the `repository`, the `version` without `v` and the full `commit`.
3. The pin workflow opens or updates a pull request that changes only this
   product's pin. The maintainer can start it by hand with the same three
   values, and it verifies them the same way.
4. The checks run on the pin pull request, including the production build with
   the import. An app identity opens it, because GitHub starts no checks for a
   pull request that a workflow opens with its own token. Merging it publishes
   the release with the next deployment of the default branch.

The pin workflow treats the notification as untrusted.

- It fails for a product that `product-docs.json` does not list, for a tag
  that is missing in the product repository and for a tag that does not point
  at the given commit. It asks GitHub itself and never trusts the payload.
- It compares versions as semantic versions. Without a pinned version, it
  accepts any verified release.
- It ends successfully without a change for the pinned release and for an
  older one. It fails if the pinned version arrives with another commit,
  because a release tag has moved.
- It keeps at most one open pin pull request per product. A newer release
  updates that pull request. The same release or an older one leaves it
  unchanged.

Serve one pinned commit per product at a stable URL. To return to an earlier
release, revert the pin.

## Pilot acceptance checks

- Build the site with Sheetsmith pinned. Confirm that all listed pages
  are imported, the entry page has one heading, the sidebar uses its label and
  each page appears once in the product index. Check that developer guides
  remain external links.
- Follow links from copied Markdown and both indexes without a base URL.
  Verify fragments, pinned repository links and absolute asset URLs.
- Pin a commit with a broken link or an unsupported asset. Check that the
  build exits with an error, names the file and position and produces no
  build output or image.
- Pin a commit that adds a page and removes another, then rebuild. Check the
  start page, navigation, search, Markdown and AI exports. The new page
  appears in all of them and the removed page in none.
- Commits for the two checks above can be local commits on top of the pinned
  one. They need not be pushed.
- Run the pin update for a newer verified release. Check that it changes only
  that product's pin, that one pull request results and that the checks run
  on it.
- Run the pin update for the pinned release and for an older one and check
  that nothing changes. Check that it fails for an unknown product and for a
  tag that does not point at the given commit. With a pin pull request open,
  check that a newer release updates it instead of opening a second one.
- Build the container image and start it. Check that it serves the pages and
  exports and that the health endpoint reports the pinned commit.
