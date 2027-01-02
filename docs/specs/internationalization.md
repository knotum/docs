# English and German documentation

**Proposal for Sheetsmith, pending review.** Keep English as the default. Add
a visible **English / Deutsch** selector that opens the same guide in the other
language. A shared link should show the same language to everyone.

| Resource | English (unchanged) | German |
| --- | --- | --- |
| Home | `/` | `/de` |
| First worksheet | `/sheetsmith` | `/de/sheetsmith` |
| Commands | `/sheetsmith/commands` | `/de/sheetsmith/commands` |
| Markdown | `/sheetsmith/commands.md` | `/de/sheetsmith/commands.md` |
| Product index | `/sheetsmith/llms.txt` | `/de/sheetsmith/llms.txt` |

This preserves links shipped with v0.1.0. Use the same slugs for both
languages. Translate titles, descriptions, navigation labels, examples and UI
copy. Keep CLI flags, YAML keys and literal output accurate. The worksheet
language (`--lang de` or `--lang en`) remains independent of the site language.

## Keeping both languages current

Finish the feature first. Before handing a PR over as ready, review the
whole diff against its base, including changes made earlier in the branch.
Drafts can stay open while the behaviour is still changing.

Keep the rule in Sheetsmith's root `AGENTS.md` for both Codex and Claude Code.
If a project `CLAUDE.md` is added, import `@AGENTS.md` there. Keep the
writing conventions and bilingual glossary in `docs/dev/writing.md`.
This workflow uses the existing review process and requires no separate
skill, CI changes or new merge checks.

When German guides are introduced, extend the existing English-only rule
to allow German guides and navigation labels alongside German fixtures.
Add the following to the handoff instructions in `AGENTS.md`.

> Before handoff, review the full PR diff for changes a user can observe.
> Update affected English and German guides, CLI help and examples together.
> Follow `docs/dev/writing.md` and try changed examples. In the handoff,
> name the pages you checked or briefly explain why the docs still apply.
> Flag any translation or verification still outstanding.

For example, a new CLI flag calls for a check of the help text, the commands
reference in both languages and any affected tutorial. An internal refactor
with unchanged behaviour can be covered by one sentence in the handoff.
Reviewers compare both guides with the shipped behaviour. A missing update
will not automatically block a merge.

## One navigation tree

Extend the [publication contract](product-documentation.md) in a separate
change. Keep the existing English files and manifest in the product repository.
Use one manifest for page selection, order and grouping. Keep the German
guides under `docs/public/de/` at the same relative paths as the originals.

```text
docs/public/
  manifest.json
  index.md
  install.md
  assets/
  de/
    index.md
    install.md
```

Read both languages from **one pinned commit**. Use each guide's first H1
as its default navigation label. Extend the manifest with optional German
labels for groups, folders, product descriptions and explicit title overrides.
Reserve `de/` within the source tree only for products opting in. Reuse shared
assets at `/sheetsmith/assets/…` and validate links and heading fragments
against the actual destination language. Source links must identify the
translated file at the pin.

## Implementation in this repository

1. **Import.** Teach the importer and generator in `src/lib/product-docs/`
   to validate each locale and emit `content/docs/{en,de}/sheetsmith/…`
   with its own `meta.json`. Use the Fumadocs directory parser because a
   period is already valid in a page name. Keep the current pin format and
   support products with English only.
2. **Routes.** Reserve `de` and `en` as product prefixes. Move the UI layouts
   and pages under `app/[lang]/`. Follow the
   [Fumadocs Next.js guide](https://fumadocs.dev/docs/next/internationalization)
   with this [configuration](https://fumadocs.dev/docs/headless/internationalization/config).

   ```ts
   const i18n = defineI18n({
     languages: ["en", "de"],
     defaultLanguage: "en",
     hideLocale: "default-locale",
     parser: "dir",
     fallbackLanguage: null,
   });
   ```

   Compose locale handling with `src/proxy.ts`. Include the root path,
   handle Markdown negotiation before HTML rewrites and exempt static
   assets, health, search, OG and export endpoints. Extend the explicit
   rewrites in `next.config.mjs` to cover German exports.
3. **UI and search.** Pass the locale to the source loader, page lookup,
   tree, metadata and OG generation. Update product entry matching to
   account for the prefix. Keep landing page copy in a small dictionary
   and select icons using stable keys. Supply Fumadocs UI translations via
   `RootProvider`. Set HTML `lang`, self-canonical URLs and reciprocal
   `hreflang` links for translated pairs. Drop fragments on language
   changes unless the target heading exists. Use the locale-aware built-in
   search with `createFromSource`.
4. **Exports.** Generate German Markdown, product and site `llms.txt` and
   `llms-full.txt` under `content/export/de/`. Keep English exports at
   their existing paths. Check the absolute URLs and language of each index.

## Rollout and acceptance

Start with a bilingual fixture, then preview the landing page, getting started,
installation and first lesson with a local Sheetsmith pin. In preview, label
links to untranslated material as English and point to the original URL.
A missing German page should return 404 and stay out of German search and
exports. For English-only products, offer the English entry explicitly.

Enable the public switch for Sheetsmith once all **13 pages at v0.1.0**
(or the full set at the selected pin) have been reviewed. In the local
preview, check the routes in both languages, Markdown negotiation, source
links, indexes and locale-specific search. Test switching from a deep link
and navigating back on mobile. Compare existing English
exports before and after the migration, and verify that `Accept-Language: de`
leaves an English URL in English.
