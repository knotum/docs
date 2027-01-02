import { error, quote, type Diagnostic } from "./diagnostics.ts";
import {
  MANIFEST_PATH,
  MAX_MANIFEST_DEPTH,
  PAGE_EXTENSION,
  PATH_SEGMENT_PATTERN,
} from "./policy.ts";

/** A page listed by file name, optionally with a sidebar label override. */
export interface ManifestPage {
  readonly kind: "page";
  /** File name relative to the current folder, such as `commands.md`. */
  readonly file: string;
  /** Sidebar label; the page title still comes from its first H1. */
  readonly label?: string;
  /** JSON location such as `pages[1].pages[0]`, for diagnostics. */
  readonly location: string;
}

/** A visual section label. It keeps the current folder. */
export interface ManifestGroup {
  readonly kind: "group";
  readonly label: string;
  readonly pages: readonly ManifestPage[];
  readonly location: string;
}

/** A collapsible folder whose children resolve inside `folder`. */
export interface ManifestFolder {
  readonly kind: "folder";
  readonly folder: string;
  readonly label: string;
  readonly entries: readonly ManifestEntry[];
  readonly location: string;
}

export type ManifestEntry = ManifestPage | ManifestGroup | ManifestFolder;

export interface Manifest {
  readonly title: string;
  readonly description: string;
  readonly de?: GermanNavigation;
  readonly entries: readonly ManifestEntry[];
}

export interface GermanNavigation {
  readonly description: string;
  /** Only the labels written in the manifest. Page titles come from each H1. */
  readonly labels: ReadonlyMap<string, string>;
}

export type ManifestResult =
  | { readonly ok: true; readonly manifest: Manifest }
  | { readonly ok: false; readonly diagnostics: readonly Diagnostic[] };

type JsonObject = Record<string, unknown>;

/**
 * Parses and structurally validates `docs/public/manifest.json`.
 * File existence and URL rules are checked by `planPublication`.
 */
export function parseManifest(
  text: string,
  file: string = MANIFEST_PATH,
): ManifestResult {
  const diagnostics: Diagnostic[] = [];
  const report = (code: string, message: string) =>
    diagnostics.push(error(code, message, { file }));

  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    // Node names the position in some syntax errors only.
    const position = /\(line (\d+) column (\d+)\)/.exec(reason);
    diagnostics.push(
      error(
        "manifest/invalid-json",
        `The manifest is not valid JSON: ${quote(reason, 200).slice(1, -1)}`,
        position
          ? { file, line: Number(position[1]), column: Number(position[2]) }
          : { file },
      ),
    );
    return { ok: false, diagnostics };
  }

  if (!isObject(data)) {
    report("manifest/invalid-type", "The manifest must be a JSON object.");
    return { ok: false, diagnostics };
  }

  checkKeys(data, ["title", "description", "pages", "de"], "manifest", report);
  const title = readText(data, "title", "manifest", report);
  const description = readText(data, "description", "manifest", report);
  const entries = readEntries(data.pages, "pages", "folder", report, 0);
  const de = "de" in data ? readGerman(data.de, report) : undefined;

  if (diagnostics.length > 0 || !title || !description || !entries) {
    return { ok: false, diagnostics };
  }

  return { ok: true, manifest: { title, description, entries, ...(de && { de }) } };
}

function readGerman(value: unknown, report: Report): GermanNavigation | undefined {
  if (!isObject(value)) {
    report("manifest/invalid-type", "manifest.de must be an object.");
    return;
  }
  checkKeys(value, ["description", "labels"], "manifest.de", report);
  const description = readText(value, "description", "manifest.de", report);
  const labels = new Map<string, string>();
  if ("labels" in value) {
    if (!isObject(value.labels)) {
      report("manifest/invalid-type", "manifest.de.labels must be an object.");
      return;
    }
    for (const key of Object.keys(value.labels)) {
      if (key.replace(INVISIBLE, "") === "" || UNSAFE_LABEL.test(key) || !key.isWellFormed()) {
        report("manifest/invalid-text", "manifest.de.labels keys must be single-line navigation labels.");
        continue;
      }
      const label = readText(value.labels, key, "manifest.de.labels", report);
      if (label) labels.set(key, label);
    }
  }
  return description ? { description, labels } : undefined;
}

type Report = (code: string, message: string) => void;
type Container = "folder" | "group";

function readEntries(
  value: unknown,
  location: string,
  container: Container,
  report: Report,
  depth: number,
): ManifestEntry[] | undefined {
  if (!Array.isArray(value)) {
    report("manifest/invalid-type", `${location} must be an array of entries.`);
    return undefined;
  }

  if (value.length === 0) {
    report("manifest/empty-pages", `${location} must list at least one entry.`);
    return undefined;
  }

  const entries: ManifestEntry[] = [];
  value.forEach((item: unknown, index) => {
    const entry = readEntry(
      item,
      `${location}[${index}]`,
      container,
      report,
      depth,
    );
    if (entry) entries.push(entry);
  });

  return entries.length === value.length ? entries : undefined;
}

function readEntry(
  value: unknown,
  location: string,
  container: Container,
  report: Report,
  depth: number,
): ManifestEntry | undefined {
  if (typeof value === "string") {
    const file = readPageFile(value, location, report);
    return file ? { kind: "page", file, location } : undefined;
  }

  if (!isObject(value)) {
    report(
      "manifest/invalid-type",
      `${location} must be a file name or an object with "page", "group" or "folder".`,
    );
    return undefined;
  }

  const kinds = (["page", "group", "folder"] as const).filter(
    (key) => key in value,
  );
  if (kinds.length !== 1) {
    report(
      "manifest/invalid-entry",
      `${location} must contain exactly one of "page", "group" or "folder".`,
    );
    return undefined;
  }

  const kind = kinds[0];
  if (kind !== "page" && container === "group") {
    report(
      "manifest/invalid-group",
      `${location}: a group can only contain page entries. Use a folder for deeper navigation.`,
    );
    return undefined;
  }

  switch (kind) {
    case "page":
      return readPageObject(value, location, report);
    case "group":
      return readGroup(value, location, report, depth);
    default:
      return readFolder(value, location, report, depth);
  }
}

function readPageObject(
  value: JsonObject,
  location: string,
  report: Report,
): ManifestPage | undefined {
  checkKeys(value, ["page", "title"], location, report);

  if (typeof value.page !== "string") {
    report("manifest/invalid-type", `${location}.page must be a file name.`);
    return undefined;
  }

  const file = readPageFile(value.page, `${location}.page`, report);
  const label =
    "title" in value ? readText(value, "title", location, report) : undefined;

  if (!file || ("title" in value && !label)) return undefined;

  return label
    ? { kind: "page", file, label, location }
    : { kind: "page", file, location };
}

function readGroup(
  value: JsonObject,
  location: string,
  report: Report,
  depth: number,
): ManifestGroup | undefined {
  checkKeys(value, ["group", "pages"], location, report);
  const label = readText(value, "group", location, report);
  const entries = readEntries(
    value.pages,
    `${location}.pages`,
    "group",
    report,
    depth,
  );

  if (!label || !entries) return undefined;

  // `readEntry` rejects anything but pages inside a group.
  const pages = entries.filter((entry) => entry.kind === "page");
  return { kind: "group", label, pages, location };
}

function readFolder(
  value: JsonObject,
  location: string,
  report: Report,
  depth: number,
): ManifestFolder | undefined {
  checkKeys(value, ["folder", "title", "pages"], location, report);

  if (depth >= MAX_MANIFEST_DEPTH) {
    report(
      "manifest/too-deep",
      `${location} nests folders more than ${MAX_MANIFEST_DEPTH} levels deep.`,
    );
    return undefined;
  }

  let folder: string | undefined;
  if (typeof value.folder !== "string") {
    report("manifest/invalid-type", `${location}.folder must be a folder name.`);
  } else if (escapesCurrentFolder(value.folder)) {
    report(
      "manifest/outside-public-directory",
      `${location}.folder ${quote(value.folder)} must stay inside the public directory.`,
    );
  } else if (/[\\/]/.test(value.folder) || value.folder === "") {
    report(
      "manifest/invalid-name",
      `${location}.folder ${quote(value.folder)} must name one subfolder. Nest folder entries for deeper paths.`,
    );
  } else if (!PATH_SEGMENT_PATTERN.test(value.folder)) {
    report(
      "manifest/invalid-name",
      `${location}.folder ${quote(value.folder)} ${NAME_RULE}`,
    );
  } else {
    folder = value.folder;
  }

  const label = readText(value, "title", location, report);
  const entries = readEntries(
    value.pages,
    `${location}.pages`,
    "folder",
    report,
    depth + 1,
  );

  if (!folder || !label || !entries) return undefined;
  return { kind: "folder", folder, label, entries, location };
}

function readPageFile(
  file: string,
  location: string,
  report: Report,
): string | undefined {
  if (escapesCurrentFolder(file)) {
    report(
      "manifest/outside-public-directory",
      `${location} ${quote(file)} must stay inside the public directory.`,
    );
    return undefined;
  }

  if (/[\\/]/.test(file) || file === "") {
    report(
      "manifest/invalid-page",
      `${location} ${quote(file)} must name a file in the current folder. Use a folder entry for subdirectories.`,
    );
    return undefined;
  }

  if (!file.endsWith(PAGE_EXTENSION)) {
    report(
      "manifest/invalid-page",
      `${location} ${quote(file)} must name a Markdown file ending in ${PAGE_EXTENSION}.`,
    );
    return undefined;
  }

  const name = file.slice(0, -PAGE_EXTENSION.length);
  if (!PATH_SEGMENT_PATTERN.test(name)) {
    report("manifest/invalid-name", `${location} ${quote(file)} ${NAME_RULE}`);
    return undefined;
  }

  return file;
}

const NAME_RULE =
  'must use lowercase letters, digits, ".", "-" or "_" and start and end with a letter or digit.';

/** True for absolute paths and paths with `.` or `..` segments. */
function escapesCurrentFolder(name: string): boolean {
  if (name.startsWith("/") || name.startsWith("\\")) return true;
  return name
    .split(/[\\/]/)
    .some((segment) => segment === "." || segment === "..");
}

/**
 * Characters that change how a label reads or where a line ends: control
 * characters, line and paragraph separators and bidirectional controls.
 */
const UNSAFE_LABEL =
  /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]/;

/** Characters that render nothing, such as zero-width spaces. */
const INVISIBLE = /[\s\u200b-\u200d\u2060\ufeff]/g;

function readText(
  value: JsonObject,
  key: string,
  location: string,
  report: Report,
): string | undefined {
  const text = value[key];

  if (!(key in value)) {
    report("manifest/missing-key", `${location} requires "${key}".`);
    return undefined;
  }

  if (typeof text !== "string" || text.replace(INVISIBLE, "") === "") {
    report(
      "manifest/invalid-type",
      `${location}.${key} must be a non-empty string.`,
    );
    return undefined;
  }

  if (UNSAFE_LABEL.test(text) || !text.isWellFormed()) {
    report(
      "manifest/invalid-text",
      `${location}.${key} must be one line of text without control characters.`,
    );
    return undefined;
  }

  return text.trim();
}

function checkKeys(
  value: JsonObject,
  allowed: readonly string[],
  location: string,
  report: Report,
): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      report(
        "manifest/unknown-key",
        `${location} has unknown key ${quote(key)}. Allowed keys: ${allowed.join(", ")}.`,
      );
    }
  }
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
