# Product documentation manifest and publication

Status: Accepted for the Sheetsmith pilot.

Each product owns its public documentation in `docs/public/`. A single
`docs/public/manifest.json` selects the pages to publish and orders the
navigation. File paths determine public URLs. Moving a page between visual
groups keeps its URL stable.

The pilot covers portable Markdown from public product repositories. The
examples assume the proposed `docs/public/` layout. The Sheetsmith pilot
commit still uses `docs/user/`. Generated API reference pages are outside
the scope of this manifest.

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
duplicate URLs before activating a release. Check the final URLs after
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

## Resolving links at the release commit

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
the released commit. Never fall back to a branch or use a GitHub link to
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
when importing a release.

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

## Release lifecycle

The shared release workflow sends an authenticated webhook identifying the
repository and released commit. Verify that the sender may publish that
product. The importer fetches that revision, validates the selected
content in a staging directory and activates it as a unit on persistent local
storage. Record the active commit for each product. Repeating the same
release must be safe. A delayed or concurrent import must never replace a
newer release with an older one.

If an import fails, keep the previous content active and report the failure
to the workflow. Allow retrying the import independently of the product release.

Serve one current release per product at a stable URL. Refresh navigation,
search and exports together without rebuilding the application. Keep imported
content out of the documentation site's Git history.

## Pilot acceptance checks

- Import the five listed Sheetsmith pages. Confirm that the entry page has
  one heading, the sidebar uses its label and each page appears once in the
  product index. Check that developer guides remain external links.
- Follow links from copied Markdown and both indexes without a base URL.
  Verify fragments, pinned repository links and absolute asset URLs.
- Stage a broken link or unsupported asset. Check that the active release
  still serves the same pages, search results and exports.
- Activate a release that adds a page and removes another. Check the start
  page, navigation, search, Markdown and AI exports without a rebuild.
  Replay the previous release notification and verify the active commit.
