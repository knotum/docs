import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { error, type Diagnostic } from "./diagnostics.ts";
import { fetchPinnedCommit, FetchError } from "./fetch.ts";
import { validateRelease, type ValidatedRelease } from "./importer.ts";
import { parsePins, PINS_PATH, type ProductPin } from "./pins.ts";

/** Directory below the site root that caches fetched product repositories. */
export const CACHE_DIRECTORY = ".cache/product-docs";

export interface ImportOptions {
  /** Root of the documentation site, which holds the pin file. */
  readonly root: string;
  /**
   * Fetch sources by repository, replacing github.com. Used to build with
   * commits of a local clone that were never pushed.
   */
  readonly sources?: ReadonlyMap<string, string>;
}

/** The validated documentation of one pinned product. */
export interface ImportedProduct {
  readonly pin: ProductPin;
  readonly release: ValidatedRelease;
}

/** Findings of one product, or of the pin file when `pin` is absent. */
export interface ImportFindings {
  readonly pin?: ProductPin;
  readonly diagnostics: readonly Diagnostic[];
}

export type ImportResult =
  | {
      readonly ok: true;
      readonly products: readonly ImportedProduct[];
      /** Warnings only. */
      readonly findings: readonly ImportFindings[];
    }
  | { readonly ok: false; readonly findings: readonly ImportFindings[] };

/**
 * Fetches every pinned commit and validates its documentation. Succeeds
 * only when every product is valid, so a build never publishes a part.
 * Writes nothing outside the fetch cache.
 */
export async function importProducts(options: ImportOptions): Promise<ImportResult> {
  let text: string;
  try {
    text = await readFile(join(options.root, PINS_PATH), "utf8");
  } catch (cause) {
    const missing = (cause as NodeJS.ErrnoException).code === "ENOENT";
    const finding = missing
      ? error("pins/missing", `${PINS_PATH} does not exist.`, { file: PINS_PATH })
      : error(
          "pins/unreadable",
          `${PINS_PATH} cannot be read: ${cause instanceof Error ? cause.message : String(cause)}`,
          { file: PINS_PATH },
        );
    return { ok: false, findings: [{ diagnostics: [finding] }] };
  }

  const parsed = parsePins(text);
  if (!parsed.ok) return { ok: false, findings: [{ diagnostics: parsed.diagnostics }] };

  const known = new Set(parsed.pins.map((pin) => pin.repository));
  const unknown = [...(options.sources?.keys() ?? [])].filter((name) => !known.has(name));
  if (unknown.length > 0) {
    return {
      ok: false,
      findings: [
        {
          diagnostics: unknown.map((name) =>
            error("pins/unknown-source", `A source is given for ${name}, which ${PINS_PATH} does not list.`),
          ),
        },
      ],
    };
  }

  const products: ImportedProduct[] = [];
  const findings: ImportFindings[] = [];
  let failed = false;

  for (const pin of parsed.pins) {
    let snapshot;
    try {
      snapshot = await fetchPinnedCommit(pin, {
        cacheDirectory: join(options.root, CACHE_DIRECTORY),
        source: options.sources?.get(pin.repository),
      });
    } catch (cause) {
      if (!(cause instanceof FetchError)) throw cause;
      failed = true;
      findings.push({
        pin,
        diagnostics: [error("import/fetch-failed", cause.message, { file: PINS_PATH })],
      });
      continue;
    }

    const result = await validateRelease(snapshot, { repository: pin.repository });
    if (result.diagnostics.length > 0) {
      findings.push({ pin, diagnostics: result.diagnostics });
    }
    if (result.ok) products.push({ pin, release: result.release });
    else failed = true;
  }

  return failed ? { ok: false, findings } : { ok: true, products, findings };
}
