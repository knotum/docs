import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DirectorySnapshot } from "@/lib/product-docs/directory-snapshot";
import { validateRelease, type ValidatedRelease } from "@/lib/product-docs/importer";
import {
  buildStagedRelease,
  normalizeOrigin,
  stagedDirectoryName,
  writeStagedRelease,
  type ReleaseManifest,
} from "@/lib/product-docs/stage";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const PREVIEW = `${COMMIT}.working-tree`;
const ORIGIN = "https://docs.knotum.io";
const fixture = fileURLToPath(new URL("./fixtures/gadgets", import.meta.url));

async function release(): Promise<ValidatedRelease> {
  const snapshot = await DirectorySnapshot.open(fixture, { commit: COMMIT });
  const result = await validateRelease(snapshot, { repository: "knotum/gadgets" });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.release;
}

const text = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes);

describe("buildStagedRelease", () => {
  it("describes the release in release.json", async () => {
    const staged = buildStagedRelease(await release(), { origin: ORIGIN });
    const manifest = JSON.parse(text(staged.files.get("release.json"))) as ReleaseManifest;

    expect(manifest).toMatchObject({
      schemaVersion: 1,
      product: "gadgets",
      title: "Gadgets",
      description: "Assemble example gadgets from YAML.",
      source: { repository: "knotum/gadgets", commit: COMMIT, snapshot: "working-tree" },
      origin: ORIGIN,
    });
    expect(manifest.navigation).toEqual([
      { type: "page", title: "Getting started", url: "/gadgets" },
      {
        type: "group",
        title: "Guides",
        children: [
          { type: "page", title: "Assembly", url: "/gadgets/assembly" },
          { type: "page", title: "Wiring", url: "/gadgets/wiring" },
        ],
      },
      {
        type: "folder",
        title: "Reference",
        path: "reference",
        children: [
          { type: "page", title: "Reference overview", url: "/gadgets/reference" },
          { type: "page", title: "Commands", url: "/gadgets/reference/commands" },
        ],
      },
    ]);
    expect(manifest.pages[0]).toEqual({
      url: "/gadgets",
      sourcePath: "docs/public/index.md",
      title: "Assemble your first gadget",
      navigationTitle: "Getting started",
      headings: [{ depth: 1, text: "Assemble your first gadget", id: "assemble-your-first-gadget" }],
      site: "pages/site/index.md",
      export: "pages/export/index.md",
    });
    expect(manifest.assets).toContainEqual({
      url: "/gadgets/assets/diagram.png",
      sourcePath: "docs/public/assets/diagram.png",
      mediaType: "image/png",
      file: "assets/diagram.png",
    });
  });

  it("lists every staged file with its digest", async () => {
    const staged = buildStagedRelease(await release(), { origin: ORIGIN });

    expect(staged.manifest.files.map((file) => file.path)).toEqual([
      "assets/diagram.png",
      "assets/example.yaml",
      "assets/manual.pdf",
      "pages/export/assembly.md",
      "pages/export/index.md",
      "pages/export/reference/commands.md",
      "pages/export/reference/index.md",
      "pages/export/wiring.md",
      "pages/site/assembly.md",
      "pages/site/index.md",
      "pages/site/reference/commands.md",
      "pages/site/reference/index.md",
      "pages/site/wiring.md",
    ]);
    for (const file of staged.manifest.files) {
      const content = staged.files.get(file.path);
      expect(content?.byteLength).toBe(file.size);
      expect(createHash("sha256").update(content!).digest("hex")).toBe(file.sha256);
    }
    expect([...staged.files.keys()]).not.toContain("assets/unused.svg");
  });

  it("renders site-relative links for the website and absolute links for exports", async () => {
    const staged = buildStagedRelease(await release(), { origin: ORIGIN });
    const site = text(staged.files.get("pages/site/index.md"));
    const exported = text(staged.files.get("pages/export/index.md"));
    const commands = text(staged.files.get("pages/export/reference/commands.md"));
    const blob = `https://github.com/knotum/gadgets/blob/${COMMIT}`;

    expect(site).toContain("# Assemble your first gadget\n");
    expect(site).toContain("![Wiring diagram](/gadgets/assets/diagram.png)");
    expect(site).toContain("[how wiring works](/gadgets/wiring#colour-codes)");
    expect(site).toContain(`[quickstart](${blob}/README.md#quickstart)`);
    expect(site).toContain(`[schema]: ${blob}/schema/gadget.v1.json`);
    expect(site).toContain(`[draft roadmap](${blob}/docs/public/draft.md)`);

    expect(exported).toContain("![Wiring diagram](https://docs.knotum.io/gadgets/assets/diagram.png)");
    expect(exported).toContain("[how wiring works](https://docs.knotum.io/gadgets/wiring#colour-codes)");
    expect(exported).toContain(`[quickstart](${blob}/README.md#quickstart)`);
    expect(commands).toContain("[manual](https://docs.knotum.io/gadgets/assets/manual.pdf)");
    expect(commands).toContain("[assembly](https://docs.knotum.io/gadgets/assembly#parts)");

    const assembly = text(staged.files.get("pages/export/assembly.md"));
    expect(assembly).toContain("[part lists](https://docs.knotum.io/gadgets/assembly#parts)");
    expect(assembly).toContain('note: "[not a link](missing.md)"');
    expect(text(staged.files.get("pages/site/assembly.md"))).toContain("[part lists](#parts)");
  });

  it("is deterministic", async () => {
    const a = buildStagedRelease(await release(), { origin: ORIGIN });
    const b = buildStagedRelease(await release(), { origin: ORIGIN });

    expect([...a.files.keys()]).toEqual([...b.files.keys()]);
    for (const [path, content] of a.files) {
      expect(Buffer.from(content).equals(Buffer.from(b.files.get(path)!))).toBe(true);
    }
  });

  it("uses the configured origin for exports", async () => {
    const staged = buildStagedRelease(await release(), { origin: "http://localhost:3000/" });

    expect(staged.manifest.origin).toBe("http://localhost:3000");
    expect(text(staged.files.get("pages/export/wiring.md"))).toContain(
      "(http://localhost:3000/gadgets/reference)",
    );
  });
});

describe("normalizeOrigin", () => {
  it.each([
    ["https://docs.knotum.io", "https://docs.knotum.io"],
    ["https://docs.knotum.io/", "https://docs.knotum.io"],
    ["http://localhost:3000", "http://localhost:3000"],
  ])("accepts %s", (origin, normalized) => {
    expect(normalizeOrigin(origin)).toBe(normalized);
  });

  it.each([
    "http://docs.knotum.io",
    "https://docs.knotum.io/docs",
    "https://docs.knotum.io?x=1",
    "docs.knotum.io",
    "ftp://docs.knotum.io",
  ])("rejects %s", (origin) => {
    expect(() => normalizeOrigin(origin)).toThrow(/not a public origin/);
  });
});

describe("writeStagedRelease", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "product-docs-stage-"));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("writes the release once and recognises an identical one", async () => {
    const staged = buildStagedRelease(await release(), { origin: ORIGIN });

    const first = await writeStagedRelease(staged, root);
    const second = await writeStagedRelease(staged, root);

    const directory = join(root, "gadgets", PREVIEW);
    expect(first).toEqual({ directory, status: "created" });
    expect(second).toEqual({ directory, status: "unchanged" });
    expect(await readFile(join(directory, "release.json"))).toEqual(
      Buffer.from(staged.files.get("release.json")!),
    );
    expect(await readFile(join(directory, "assets", "diagram.png"))).toEqual(
      Buffer.from(staged.files.get("assets/diagram.png")!),
    );
    expect(await readdir(join(root, "gadgets"))).toEqual([PREVIEW]);
  });

  it("replaces a release of the same commit that was staged differently", async () => {
    const validated = await release();
    await writeStagedRelease(buildStagedRelease(validated, { origin: ORIGIN }), root);

    const result = await writeStagedRelease(
      buildStagedRelease(validated, { origin: "http://localhost:3000" }),
      root,
    );

    expect(result.status).toBe("replaced");
    const manifest = JSON.parse(
      await readFile(join(result.directory, "release.json"), "utf8"),
    ) as ReleaseManifest;
    expect(manifest.origin).toBe("http://localhost:3000");
    expect(await readdir(join(root, "gadgets"))).toEqual([PREVIEW]);
  });

  it("keeps previews apart from releases staged from Git", async () => {
    const validated = await release();
    const fromGit = buildStagedRelease({ ...validated, snapshot: "git" }, { origin: ORIGIN });
    const preview = buildStagedRelease(validated, { origin: ORIGIN });

    expect(stagedDirectoryName(fromGit)).toBe(COMMIT);
    expect(stagedDirectoryName(preview)).toBe(PREVIEW);

    await writeStagedRelease(fromGit, root);
    const result = await writeStagedRelease(preview, root);

    expect(result.status).toBe("created");
    expect((await readdir(join(root, "gadgets"))).sort()).toEqual([COMMIT, PREVIEW]);
  });

  it("refuses bundle paths outside the release directory", async () => {
    const staged = buildStagedRelease(await release(), { origin: ORIGIN });
    const files = new Map(staged.files);
    files.set("../escape.txt", new Uint8Array());

    await expect(writeStagedRelease({ ...staged, files }, root)).rejects.toThrow(
      /outside the release/,
    );
    expect(await readdir(join(root, "gadgets"))).toEqual([]);
  });
});
