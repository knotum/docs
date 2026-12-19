import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DirectorySnapshot } from "@/lib/product-docs/directory-snapshot";
import { validateRelease } from "@/lib/product-docs/importer";
import { buildStagedRelease, writeStagedRelease } from "@/lib/product-docs/stage";

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return { ...actual, rename: vi.fn(actual.rename) };
});

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const fixture = fileURLToPath(new URL("./fixtures/gadgets", import.meta.url));
let root: string | undefined;

afterEach(async () => {
  vi.mocked(fs.rename).mockReset();
  if (root) await rm(root, { recursive: true, force: true });
});

describe("writeStagedRelease failures", () => {
  it("puts the earlier release back when the new one cannot take its place", async () => {
    const actual = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
    vi.mocked(fs.rename).mockImplementation(actual.rename);
    root = await mkdtemp(join(tmpdir(), "product-docs-restore-"));

    const snapshot = await DirectorySnapshot.open(fixture, { commit: COMMIT });
    const result = await validateRelease(snapshot, { repository: "knotum/gadgets" });
    if (!result.ok) throw new Error("expected a valid release");

    const first = await writeStagedRelease(
      buildStagedRelease(result.release, { origin: "https://docs.knotum.io" }),
      root,
    );
    const before = await readFile(join(first.directory, "release.json"));

    vi.mocked(fs.rename).mockImplementation(async (from, to) => {
      if (String(from).endsWith(".tmp")) throw new Error("disk full");
      return actual.rename(from, to);
    });

    await expect(
      writeStagedRelease(
        buildStagedRelease(result.release, { origin: "http://localhost:3000" }),
        root,
      ),
    ).rejects.toThrow("disk full");

    expect(await readFile(join(first.directory, "release.json"))).toEqual(before);
    expect(await readdir(join(root, "gadgets"))).toEqual([`${COMMIT}.working-tree`]);
  });
});
