import { defineI18n } from "fumadocs-core/i18n";
import { uiTranslations } from "fumadocs-ui/i18n";
import { locales } from "./product-docs/locale";

export const i18n = defineI18n({
  languages: [...locales],
  defaultLanguage: "en",
  hideLocale: "default-locale",
  parser: "dir",
  fallbackLanguage: null,
});

export const translations = i18n
  .translations()
  .extend(uiTranslations())
  .add({
    en: { displayName: "English" },
    de: {
      displayName: "Deutsch",
      "Back to Home(404 not found page)": "Zur Startseite",
      "Choose a language(language switcher)": "Sprache auswählen",
      "Close Search(search dialog)(aria-label)": "Suche schließen",
      "Close Sidebar(aria-label)": "Seitenleiste schließen",
      "Close Sidebar(sidebar)(aria-label)": "Seitenleiste schließen",
      "Collapse Sidebar(sidebar)(aria-label)": "Seitenleiste einklappen",
      "Copied Anchor Link(heading anchor)(aria-label)": "Abschnittslink kopiert",
      "Copied Markdown(page actions)": "Markdown kopiert",
      "Copied Text(code block)(aria-label)": "Text kopiert",
      "Copy Anchor Link(heading anchor)(aria-label)": "Abschnittslink kopieren",
      "Copy Markdown(page actions)": "Markdown kopieren",
      "Copy Text(code block)(aria-label)": "Text kopieren",
      "Dark(theme switcher)(aria-label)": "Dunkel",
      "Edit on GitHub(edit page)": "Auf GitHub bearbeiten",
      "Hide Sidebar(sidebar)": "Seitenleiste ausblenden",
      "Language(language switcher)": "Sprache",
      "Layout Tab(layout tab trigger)": "Produkt auswählen",
      "Light(theme switcher)(aria-label)": "Hell",
      "Next Page(pagination)": "Nächste Seite",
      "No Headings(table of contents)": "Keine Überschriften",
      "No results found(search dialog)": "Keine Treffer",
      "On this page(table of contents)": "Auf dieser Seite",
      "Open Search(search trigger)(aria-label)": "Suche öffnen",
      "Open Sidebar(aria-label)": "Seitenleiste öffnen",
      "Open Sidebar(sidebar)(aria-label)": "Seitenleiste öffnen",
      "Open in ChatGPT(page actions)": "In ChatGPT öffnen",
      "Open in Claude(page actions)": "In Claude öffnen",
      "Open in Cursor(page actions)": "In Cursor öffnen",
      "Open in GitHub(page actions)": "Auf GitHub öffnen",
      "Open in Scira AI(page actions)": "In Scira AI öffnen",
      "Open(page actions)": "Öffnen",
      "Options(aria-label)": "Optionen",
      "Page Not Found(404 not found page)": "Seite nicht gefunden",
      "Previous Page(pagination)": "Vorherige Seite",
      "Read {url}, I want to ask questions about it.(page actions)":
        "Lies {url}. Ich habe Fragen dazu.",
      "Search failed(search dialog)": "Suche fehlgeschlagen",
      "Search failed, showing results for {query}(search dialog)":
        "Suche fehlgeschlagen. Treffer für {query}",
      "Search(search dialog)": "Suchen",
      "Search(search trigger)": "Suche",
      "Show Sidebar(sidebar)": "Seitenleiste einblenden",
      "Skip to Content(skip link)": "Zum Inhalt",
      "System(theme switcher)(aria-label)": "System",
      "Table of Contents(inline table of contents)": "Inhalt",
      "Theme(site menu)": "Darstellung",
      "Toggle Menu(home layout header)(aria-label)": "Menü umschalten",
      "Toggle Theme(theme switcher)(aria-label)": "Darstellung wechseln",
      "View as Markdown(page actions)": "Als Markdown anzeigen",
    },
  });
