import { error, type Diagnostic } from "./diagnostics.ts";
import type { LinkUse } from "./markdown.ts";
import { ASSETS_DIRECTORY, PATH_SEGMENT_PATTERN, PUBLIC_DIRECTORY } from "./policy.ts";
import { resolveAssetUrl } from "./resolve-url.ts";
import type { FileIndex, RepositorySnapshot } from "./snapshot.ts";

const KIB = 1024;
const MIB = 1024 * KIB;

export interface AssetFormat {
  readonly mediaType: string;
  /** Whether the format may be embedded as an image or only linked. */
  readonly embeddable: boolean;
  readonly maxBytes: number;
  /** Returns a reason when the bytes do not match the format. */
  readonly check: (bytes: Uint8Array) => string | undefined;
}

/** Platform-owned format allowlist and size limits for assets. */
export interface AssetPolicy {
  /** Allowed formats keyed by lowercase extension without the dot. */
  readonly formats: Readonly<Record<string, AssetFormat>>;
  /** Known formats that are refused, with the reason shown to authors. */
  readonly refused: Readonly<Record<string, string>>;
  /** Upper bound for all published assets of one release. */
  readonly maxTotalBytes: number;
}

const png: AssetFormat = {
  mediaType: "image/png",
  embeddable: true,
  maxBytes: 2 * MIB,
  check: (bytes) =>
    startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
      ? undefined
      : "does not start with a PNG signature",
};

const jpeg: AssetFormat = {
  mediaType: "image/jpeg",
  embeddable: true,
  maxBytes: 2 * MIB,
  check: (bytes) =>
    startsWith(bytes, [0xff, 0xd8, 0xff])
      ? undefined
      : "does not start with a JPEG signature",
};

const webp: AssetFormat = {
  mediaType: "image/webp",
  embeddable: true,
  maxBytes: 2 * MIB,
  check: (bytes) =>
    ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 12) === "WEBP"
      ? undefined
      : "does not start with a WebP signature",
};

const pdf: AssetFormat = {
  mediaType: "application/pdf",
  embeddable: false,
  maxBytes: 10 * MIB,
  check: (bytes) =>
    ascii(bytes, 0, 5) === "%PDF-" ? undefined : "does not start with %PDF-",
};

function textFormat(
  mediaType: string,
  parse?: (text: string) => void,
): AssetFormat {
  return {
    mediaType,
    embeddable: false,
    maxBytes: 1 * MIB,
    check: (bytes) => {
      const text = decodeText(bytes);
      if (text === undefined) return "is not valid UTF-8 text";
      if (/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/.test(text)) {
        return "contains control characters";
      }
      if (!parse) return undefined;
      try {
        parse(text);
        return undefined;
      } catch (cause) {
        return `cannot be parsed: ${cause instanceof Error ? cause.message : String(cause)}`;
      }
    },
  };
}

const yaml = textFormat("application/yaml");

export const DEFAULT_ASSET_POLICY: AssetPolicy = {
  formats: {
    png,
    jpg: jpeg,
    jpeg,
    webp,
    pdf,
    yaml,
    yml: yaml,
    json: textFormat("application/json", (text) => JSON.parse(text)),
    csv: textFormat("text/csv"),
    txt: textFormat("text/plain"),
  },
  refused: {
    svg: "SVG assets are refused until the importer can sanitize them. Export the figure as PNG or WebP.",
    zip: "ZIP archives are outside the pilot. Link the files individually or host the archive elsewhere.",
  },
  maxTotalBytes: 25 * MIB,
};

/** A reference from a page to a file under the assets directory. */
export interface AssetReference {
  /** Repository-relative path of the asset. */
  readonly sourcePath: string;
  readonly uses: readonly LinkUse[];
  /** Page that references the asset. */
  readonly file: string;
  readonly line: number;
  readonly column: number;
}

export interface PublishedAsset {
  readonly sourcePath: string;
  /** Path relative to the public directory, such as `assets/plot.png`. */
  readonly publicPath: string;
  readonly url: string;
  readonly mediaType: string;
  readonly content: Uint8Array;
}

export interface AssetResult {
  /** Valid assets in path order; empty when any asset fails. */
  readonly assets: readonly PublishedAsset[];
  readonly diagnostics: readonly Diagnostic[];
}

/**
 * Applies the asset rules to every referenced file under the assets
 * directory. Unreferenced files are never read or published. Checks run on
 * the name, extension, use, size and content of each file.
 */
export async function validateAssets(
  references: readonly AssetReference[],
  product: string,
  snapshot: Pick<RepositorySnapshot, "readFile">,
  files: FileIndex,
  policy: AssetPolicy = DEFAULT_ASSET_POLICY,
): Promise<AssetResult> {
  const diagnostics: Diagnostic[] = [];
  const assets: PublishedAsset[] = [];
  const byPath = new Map<string, AssetReference[]>();
  let totalBytes = 0;

  for (const reference of references) {
    const list = byPath.get(reference.sourcePath) ?? [];
    list.push(reference);
    byPath.set(reference.sourcePath, list);
  }

  for (const [sourcePath, refs] of [...byPath].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const first = refs[0];
    if (!first) continue;
    const report = (code: string, message: string, at: AssetReference = first) =>
      diagnostics.push(
        error(code, `${sourcePath} ${message}`, {
          file: at.file,
          line: at.line,
          column: at.column,
        }),
      );

    const publicPath = sourcePath.slice(PUBLIC_DIRECTORY.length + 1);
    if (
      !sourcePath.startsWith(`${ASSETS_DIRECTORY}/`) ||
      !publicPath.split("/").every((segment) => PATH_SEGMENT_PATTERN.test(segment))
    ) {
      report(
        "asset/invalid-name",
        `must live under ${ASSETS_DIRECTORY}/ and use lowercase letters, digits, ".", "-" or "_" in each name.`,
      );
      continue;
    }

    const entry = files.get(sourcePath);
    if (!entry) {
      report("asset/missing", "does not exist.");
      continue;
    }
    if (entry.kind !== "file") {
      report("asset/not-regular-file", `is a ${entry.kind}, not a regular file.`);
      continue;
    }

    const name = sourcePath.slice(sourcePath.lastIndexOf("/") + 1);
    const dot = name.lastIndexOf(".");
    const extension = dot > 0 ? name.slice(dot + 1) : "";
    const refusal = policy.refused[extension];
    const format = policy.formats[extension];
    if (refusal || !format) {
      report(
        "asset/unsupported-format",
        refusal ??
          `has an unsupported format. Allowed extensions: ${Object.keys(policy.formats).join(", ")}.`,
      );
      continue;
    }

    const embedded = refs.filter((ref) => ref.uses.includes("image"));
    if (!format.embeddable && embedded.length > 0) {
      for (const ref of embedded) {
        report(
          "asset/invalid-use",
          `cannot be embedded as an image (${format.mediaType}). Link to it as a download instead.`,
          ref,
        );
      }
      continue;
    }

    if (entry.size > format.maxBytes) {
      report(
        "asset/too-large",
        `is ${formatBytes(entry.size)}, above the ${formatBytes(format.maxBytes)} limit for ${format.mediaType}.`,
      );
      continue;
    }

    const content = await snapshot.readFile(sourcePath);
    // Sizes from the file listing can be stale for working trees.
    if (content.byteLength > format.maxBytes) {
      report(
        "asset/too-large",
        `is ${formatBytes(content.byteLength)}, above the ${formatBytes(format.maxBytes)} limit for ${format.mediaType}.`,
      );
      continue;
    }

    const problem = format.check(content);
    if (problem) {
      report("asset/invalid-content", `${problem}, so it is not a valid .${extension} file.`);
      continue;
    }

    totalBytes += content.byteLength;
    assets.push({
      sourcePath,
      publicPath,
      url: resolveAssetUrl(product, publicPath),
      mediaType: format.mediaType,
      content,
    });
  }

  if (totalBytes > policy.maxTotalBytes) {
    diagnostics.push(
      error(
        "asset/total-too-large",
        `Published assets total ${formatBytes(totalBytes)}, above the ${formatBytes(policy.maxTotalBytes)} limit per release.`,
      ),
    );
  }

  return diagnostics.length > 0
    ? { assets: [], diagnostics }
    : { assets, diagnostics };
}

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  return signature.every((byte, index) => bytes[index] === byte);
}

function ascii(bytes: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...bytes.subarray(start, end));
}

function decodeText(bytes: Uint8Array): string | undefined {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

function formatBytes(bytes: number): string {
  if (bytes >= MIB) return `${(bytes / MIB).toFixed(1)} MiB`;
  if (bytes >= KIB) return `${(bytes / KIB).toFixed(1)} KiB`;
  return `${bytes} B`;
}
