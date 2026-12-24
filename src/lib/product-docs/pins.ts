import { error, quote, type Diagnostic } from "./diagnostics.ts";
import { productSlugFromRepository } from "./navigation.ts";

/** The file that pins one commit per product, relative to the site root. */
export const PINS_PATH = "product-docs.json";

const COMMIT_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
// Semantic Versioning 2.0.0 without build metadata, which a tag does not carry.
const IDENTIFIER = "(?:0|[1-9]\\d*|\\d*[A-Za-z-][0-9A-Za-z-]*)";
const VERSION = new RegExp(
  `^(0|[1-9]\\d*)\\.(0|[1-9]\\d*)\\.(0|[1-9]\\d*)(?:-(${IDENTIFIER}(?:\\.${IDENTIFIER})*))?$`,
);

/** Orders two numbers written without leading zeros, however long they are. */
function compareNumbers(a: string, b: string): number {
  if (a.length !== b.length) return a.length - b.length;
  return a === b ? 0 : a < b ? -1 : 1;
}

/** One product and the commit whose documentation the site publishes. */
export interface ProductPin {
  /** GitHub `owner/name`. */
  readonly repository: string;
  /** URL prefix of the product, derived from the repository name. */
  readonly product: string;
  /** Full commit SHA. */
  readonly commit: string;
  /** Released version at that commit, without a leading `v`. */
  readonly version?: string;
}

export type PinsResult =
  | { readonly ok: true; readonly pins: readonly ProductPin[] }
  | { readonly ok: false; readonly diagnostics: readonly Diagnostic[] };

/** True for a semantic version such as `0.1.0` or `1.0.0-rc.1`. */
export function isVersion(value: string): boolean {
  return VERSION.test(value);
}

/**
 * Orders two semantic versions: negative when `a` is older than `b`, zero
 * when they are equal and positive when `a` is newer. A pre-release is
 * older than its release.
 */
export function compareVersions(a: string, b: string): number {
  const left = VERSION.exec(a);
  const right = VERSION.exec(b);
  if (!left || !right) throw new Error("Not a semantic version.");

  for (const index of [1, 2, 3]) {
    const difference = compareNumbers(left[index]!, right[index]!);
    if (difference !== 0) return difference;
  }

  const [leftTag, rightTag] = [left[4], right[4]];
  if (leftTag === undefined || rightTag === undefined) {
    return leftTag === rightTag ? 0 : leftTag === undefined ? 1 : -1;
  }

  const leftParts = leftTag.split(".");
  const rightParts = rightTag.split(".");
  for (let index = 0; index < Math.max(leftParts.length, rightParts.length); index++) {
    const [x, y] = [leftParts[index], rightParts[index]];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;

    const [xNumeric, yNumeric] = [/^\d+$/.test(x), /^\d+$/.test(y)];
    if (xNumeric && yNumeric) return compareNumbers(x, y);
    if (xNumeric !== yNumeric) return xNumeric ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

/** Reads and checks the pin file. Reports every problem it finds. */
export function parsePins(text: string, file = PINS_PATH): PinsResult {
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
        "pins/invalid-json",
        `The pin file is not valid JSON: ${quote(reason, 200).slice(1, -1)}`,
        position
          ? { file, line: Number(position[1]), column: Number(position[2]) }
          : { file },
      ),
    );
    return { ok: false, diagnostics };
  }

  if (!isObject(data) || !Array.isArray(data.products)) {
    report("pins/invalid-type", 'The pin file must be an object with a "products" array.');
    return { ok: false, diagnostics };
  }
  for (const key of Object.keys(data)) {
    if (key !== "products") {
      report("pins/unknown-key", `Unknown key ${quote(key)}. Allowed key: products.`);
    }
  }

  const pins: ProductPin[] = [];
  const seen = new Set<string>();

  data.products.forEach((entry: unknown, index: number) => {
    const at = `products[${index}]`;
    if (!isObject(entry)) {
      report("pins/invalid-type", `${at} must be an object.`);
      return;
    }
    for (const key of Object.keys(entry)) {
      if (!["repository", "commit", "version"].includes(key)) {
        report(
          "pins/unknown-key",
          `${at} has unknown key ${quote(key)}. Allowed keys: repository, commit, version.`,
        );
      }
    }

    const { repository, commit, version } = entry;
    const product =
      typeof repository === "string" ? productSlugFromRepository(repository) : undefined;
    if (typeof repository !== "string" || !product) {
      report(
        "pins/invalid-repository",
        `${at}.repository must be a GitHub owner/name whose name can serve as a URL prefix (lowercase letters, digits and hyphens).`,
      );
    } else if (seen.has(product)) {
      report(
        "pins/duplicate-product",
        `${at}.repository ${quote(repository)} would publish under /${product}, which another entry already uses.`,
      );
    }

    if (typeof commit !== "string" || !COMMIT_SHA.test(commit)) {
      report(
        "pins/invalid-commit",
        `${at}.commit must be a full commit SHA in lowercase. Never pin a branch or a tag name.`,
      );
    }

    if (version !== undefined && (typeof version !== "string" || !isVersion(version))) {
      report(
        "pins/invalid-version",
        `${at}.version must be a version such as 0.1.0, without a leading "v".`,
      );
    }

    if (typeof repository === "string" && product && !seen.has(product)) {
      seen.add(product);
      if (typeof commit === "string" && COMMIT_SHA.test(commit)) {
        pins.push({
          repository,
          product,
          commit,
          ...(typeof version === "string" && isVersion(version) ? { version } : {}),
        });
      }
    }
  });

  return diagnostics.length > 0 ? { ok: false, diagnostics } : { ok: true, pins };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
