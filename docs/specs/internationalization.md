# English and German documentation

English pages keep the URLs shipped with Sheetsmith v0.1.0. German pages use
the same slugs under `/de`. The URL decides the language, so a link opens the
same page for everyone regardless of browser settings. URLs starting with
`/en` redirect to their unprefixed form.

| Resource | English | German |
| --- | --- | --- |
| Home | `/` | `/de` |
| First worksheet | `/sheetsmith` | `/de/sheetsmith` |
| Commands | `/sheetsmith/commands` | `/de/sheetsmith/commands` |
| Markdown | `/sheetsmith/commands.md` | `/de/sheetsmith/commands.md` |
| Product index | `/sheetsmith/llms.txt` | `/de/sheetsmith/llms.txt` |
| All guides | `/llms-full.txt` | `/de/llms-full.txt` |

Both home pages are always available. The language switch on a guide opens
its counterpart at the same pin. It drops the fragment because translated
headings have different IDs. Each page has a canonical URL. Translated
pairs link to one another through `hreflang`.

## Add German guides to a product

Keep the English files in `docs/public/`. Add the German files at the same
relative paths under `docs/public/de/`. Use one commit and one
[manifest](product-documentation.md#navigation-and-urls) for both languages.

```text
docs/public/
  manifest.json
  index.md
  commands.md
  assets/
  de/
    index.md
    commands.md
```

Add a `de` object to the manifest. The product name stays the same. Supply
a German description and a map from the exact English navigation labels to
their German equivalents.

```json
{
  "title": "Sheetsmith",
  "description": "Create printable worksheets from YAML.",
  "de": {
    "description": "Erstelle druckfertige Arbeitsblätter aus YAML.",
    "labels": {
      "Getting started": "Erste Schritte",
      "Reference": "Referenz"
    }
  },
  "pages": [
    { "page": "index.md", "title": "Getting started" },
    { "group": "Reference", "pages": ["commands.md"] }
  ]
}
```

- The `pages` array selects and orders both sets of guides. A German file
  without a listed English counterpart stays unpublished. With `de` present,
  `de/index.md` is required and `de/` is reserved for translations.
- Each guide supplies its own H1. The optional `labels` map translates
  explicit page titles in the sidebar, group names and folder titles.
  A missing override uses the German H1 for a page and the original label
  for a group or folder.
- Link to another German page with a relative link such as
  `commands.md#programmversion-prüfen`, using the actual destination heading. From
  `de/index.md`, link to a shared asset with `../assets/example.yaml`.
  Both languages use the same published asset URL.
- A missing translation has no switch, German route, search entry or
  export. Link explicitly to an English guide when needed and label the
  link as English. Empty groups and folders disappear from navigation.

When the pin only contains English, as in Sheetsmith v0.1.0, the German
home page identifies the guides as English and links to their existing
URLs. If no product has German guides, it offers English search and says so.
A release containing the translations enables the German guides when
its [pin is updated](../../README.md#pin-a-release).

## Maintain both languages

Finish the feature first if it is still changing. Before handoff, review
the entire diff against the target branch. Update affected guides, help
and examples together. Name the pages checked in the PR or explain why
the existing copy still applies. Flag gaps while the change is a draft.

Codex and Claude Code share the rule in each repository's `AGENTS.md`.
`CLAUDE.md` imports it. Sheetsmith keeps the glossary and writing conventions
in `docs/dev/writing.md`. English is the starting point for guide edits.
Translate explanations and preserve literal output, flags, filenames and
YAML keys. The language of a worksheet is a separate choice.

## Verify the site

Use a [local pin](../../README.md#build-with-a-local-commit) to preview a
product change. Check the release pin separately and restore it before
committing the site changes.

1. Open both home pages and a deep link. Switch languages and go back on
   mobile. Check the heading, sidebar, search results and pinned source.
2. Compare Copy Markdown with the explicit `.md` URL and the response to
   `Accept: text/markdown`. Check the absolute links and fragments in both
   the product and site indexes and their full texts.
3. For an English-only pin, verify that German guide URLs return 404 and
   the German home page still opens the English guides.

The two route trees in `src/app/(en)/` and `src/app/de/` share the UI in
`src/app/_shared/`. Edit the home page copy in `home.tsx` and the Fumadocs
translations in `src/lib/i18n.ts`. The importer generates separate navigation
and exports for each language. English paths stay unchanged and German
files live under `content/docs/de/` and `content/export/de/`.
