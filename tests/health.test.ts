import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { GET } from "@/app/health/route";
import { healthReport } from "@/lib/health";
import { parsePins } from "@/lib/product-docs/pins";

describe("healthReport", () => {
  it("reports each pin with its version, or null before the first release", () => {
    const report = healthReport({
      products: [
        { repository: "knotum/gadgets", commit: "0123456789abcdef0123456789abcdef01234567" },
        {
          repository: "knotum/widgets",
          commit: "89abcdef0123456789abcdef0123456789abcdef",
          version: "1.2.0",
        },
      ],
    });

    expect(report).toEqual({
      status: "ok",
      products: [
        {
          repository: "knotum/gadgets",
          commit: "0123456789abcdef0123456789abcdef01234567",
          version: null,
        },
        {
          repository: "knotum/widgets",
          commit: "89abcdef0123456789abcdef0123456789abcdef",
          version: "1.2.0",
        },
      ],
    });
  });

  it("reports no products when none is pinned", () => {
    expect(healthReport({ products: [] })).toEqual({ status: "ok", products: [] });
  });
});

describe("GET /health", () => {
  it("answers with the pins of this repository and is never cached", async () => {
    const pins = parsePins(await readFile(new URL("../product-docs.json", import.meta.url), "utf8"));
    if (!pins.ok) throw new Error("The pin file of this repository is invalid.");

    const response = GET();

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Content-Type")).toContain("application/json");
    expect(await response.json()).toEqual({
      status: "ok",
      products: pins.pins.map(({ repository, commit, version }) => ({
        repository,
        commit,
        version: version ?? null,
      })),
    });
  });
});
