import pinFile from "../../product-docs.json";

/** What a deployment serves, as `GET /health` reports it. */
export interface HealthReport {
  readonly status: "ok";
  readonly products: readonly {
    readonly repository: string;
    readonly commit: string;
    /** Released version at that commit, or `null` before the first release. */
    readonly version: string | null;
  }[];
}

interface PinFile {
  readonly products: readonly {
    readonly repository: string;
    readonly commit: string;
    readonly version?: string;
  }[];
}

/**
 * Reports the pins that this build imported. The pin file is part of the
 * bundle, and the build fails unless every pinned commit was imported, so
 * the report names what the running site serves.
 */
export function healthReport(pins: PinFile = pinFile): HealthReport {
  return {
    status: "ok",
    products: pins.products.map(({ repository, commit, version }) => ({
      repository,
      commit,
      version: version ?? null,
    })),
  };
}
