export type Severity = "error" | "warning";

/**
 * A deterministic import finding. Errors block a release; warnings are
 * reported but never change what gets published.
 */
export interface Diagnostic {
  readonly severity: Severity;
  /** Stable identifier such as `manifest/unknown-key` or `link/missing-target`. */
  readonly code: string;
  readonly message: string;
  /** Repository-relative path of the file the finding refers to. */
  readonly file?: string;
  /** 1-based line in `file`. */
  readonly line?: number;
  /** 1-based column in `file`. */
  readonly column?: number;
}

export interface DiagnosticLocation {
  readonly file?: string;
  readonly line?: number;
  readonly column?: number;
}

export function error(
  code: string,
  message: string,
  location: DiagnosticLocation = {},
): Diagnostic {
  return { severity: "error", code, message, ...location };
}

export function warning(
  code: string,
  message: string,
  location: DiagnosticLocation = {},
): Diagnostic {
  return { severity: "warning", code, message, ...location };
}

export function hasErrors(diagnostics: readonly Diagnostic[]): boolean {
  return diagnostics.some((diagnostic) => diagnostic.severity === "error");
}

/** Orders diagnostics by file and position so reports are stable. */
export function sortDiagnostics(
  diagnostics: readonly Diagnostic[],
): Diagnostic[] {
  return [...diagnostics].sort(
    (a, b) =>
      compareText(a.file ?? "", b.file ?? "") ||
      (a.line ?? 0) - (b.line ?? 0) ||
      (a.column ?? 0) - (b.column ?? 0) ||
      compareText(a.code, b.code) ||
      compareText(a.message, b.message),
  );
}

/** Formats a diagnostic as `file:line:column severity code message`. */
export function formatDiagnostic(diagnostic: Diagnostic): string {
  const location = [diagnostic.file, diagnostic.line, diagnostic.column]
    .filter((part) => part !== undefined)
    .join(":");
  const prefix = location ? `${location} ` : "";

  return `${prefix}${diagnostic.severity} ${diagnostic.code} ${diagnostic.message}`;
}

function compareText(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}
