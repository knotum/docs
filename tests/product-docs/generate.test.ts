import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fromMarkdown } from "mdast-util-from-markdown";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeOpenFence } from "@/lib/product-docs/exports";
import { generateSite, writeSite, type GeneratedFiles } from "@/lib/product-docs/generate";
import type { ImportedProduct } from "@/lib/product-docs/import";
import { validateRelease } from "@/lib/product-docs/importer";
import { analyzePage } from "@/lib/product-docs/markdown";
import { remarkProductPage } from "@/lib/product-docs/remark-product-page";
import { MemorySnapshot } from "@/lib/product-docs/snapshot";
import { COMMIT, fixtureSnapshot } from "./fixture";

const site = { name: "Example Docs", origin: "https://docs.example.com" };
const blob = `https://github.com/knotum/gadgets/blob/${COMMIT}`;

async function product(
  repository: string,
  files?: Record<string, string>,
): Promise<ImportedProduct> {
  const snapshot = files
    ? new MemorySnapshot({ commit: COMMIT, files })
    : await fixtureSnapshot(repository.split("/")[1]!);
  const result = await validateRelease(snapshot, { repository });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));

  return {
    pin: { repository, product: result.release.product, commit: COMMIT },
    release: result.release,
  };
}

function small(repository: string, pages: Record<string, string>): Promise<ImportedProduct> {
  return product(repository, {
    "docs/public/manifest.json": JSON.stringify({
      title: "Widgets",
      description: "Example widgets.",
      pages: Object.keys(pages),
    }),
    ...Object.fromEntries(Object.entries(pages).map(([name, text]) => [`docs/public/${name}`, text])),
  });
}

let gadgets: ImportedProduct;
let files: GeneratedFiles;
const text = (path: string) => {
  const content = files.get(path);
  if (typeof content !== "string") throw new Error(`No text file at ${path}`);
  return content;
};

beforeAll(async () => {
  gadgets = await product("knotum/gadgets");
  const result = generateSite([gadgets], site);
  if (!result.ok) throw new Error(JSON.stringify(result.findings));
  files = result.files;
});

describe("generateSite", () => {
  it("writes pages, navigation, exports and referenced assets, and nothing else", () => {
    expect([...files.keys()].sort()).toEqual([
      "content/docs/gadgets/assembly.md",
      "content/docs/gadgets/index.md",
      "content/docs/gadgets/meta.json",
      "content/docs/gadgets/reference/commands.md",
      "content/docs/gadgets/reference/index.md",
      "content/docs/gadgets/reference/meta.json",
      "content/docs/gadgets/wiring.md",
      "content/export/gadgets.md",
      "content/export/gadgets/assembly.md",
      "content/export/gadgets/llms-full.txt",
      "content/export/gadgets/llms.txt",
      "content/export/gadgets/reference.md",
      "content/export/gadgets/reference/commands.md",
      "content/export/gadgets/wiring.md",
      "content/export/llms-full.txt",
      "content/export/llms.txt",
      "public/gadgets/assets/diagram.png",
      "public/gadgets/assets/example.yaml",
      "public/gadgets/assets/manual.pdf",
    ]);
  });

  it("orders the sidebar like the manifest, with groups as sections", () => {
    expect(JSON.parse(text("content/docs/gadgets/meta.json"))).toEqual({
      title: "Gadgets",
      description: "Assemble example gadgets from YAML.",
      root: true,
      pages: ["./index.md", "---Guides---", "./assembly.md", "./wiring.md", "./reference"],
    });
    expect(JSON.parse(text("content/docs/gadgets/reference/meta.json"))).toEqual({
      title: "Reference",
      pages: ["./index.md", "./commands.md"],
    });
  });

  it("uses the same page list for German navigation, links and exports", async () => {
    const widgets = await product("knotum/widgets", {
      "docs/public/manifest.json": JSON.stringify({
        title: "Widgets",
        description: "Build a widget.",
        de: {
          description: "Baue ein Widget.",
          labels: { Start: "Einstieg", Guides: "Anleitungen", Tools: "Werkzeuge" },
        },
        pages: [
          { page: "index.md", title: "Start" },
          { group: "Guides", pages: ["setup.md", "extras.md"] },
          { group: "English only", pages: ["notes.md"] },
          { folder: "tools", title: "Tools", pages: ["drill.md"] },
          { folder: "other", title: "Other", pages: ["appendix.md"] },
        ],
      }),
      "docs/public/index.md": "# Welcome\n\n[Next][next]\n\n[next]: setup.md\n",
      "docs/public/setup.md": "# Setup\n",
      "docs/public/extras.md": "# Extras\n",
      "docs/public/notes.md": "# Notes\n",
      "docs/public/tools/drill.md": "# Drill\n",
      "docs/public/other/appendix.md": "# Appendix\n",
      "docs/public/de/index.md": "# Willkommen\n\n[Weiter][next]\n\n[next]: setup.md#gerät\n",
      "docs/public/de/setup.md": "# Einrichtung\n\n## Gerät\n\n[Vorlage](../assets/example.yaml)\n",
      "docs/public/de/tools/drill.md": "# Bohrer\n\n[Zusatz (EN)](../../extras.md)\n",
      "docs/public/de/unlisted.md": "# Entwurf\n",
      "docs/public/assets/example.yaml": "widget: example\n",
    });
    const result = generateSite([widgets, gadgets], site);
    if (!result.ok) throw new Error(JSON.stringify(result.findings));

    const output = result.files;
    const root = "content/docs/de/widgets";
    const exports = "content/export/de";
    expect(JSON.parse(output.get(`${root}/meta.json`) as string)).toEqual({
      root: true,
      title: "Widgets",
      description: "Baue ein Widget.",
      pages: ["./index.md", "---Anleitungen---", "./setup.md", "./tools"],
    });
    expect(JSON.parse(output.get(`${root}/tools/meta.json`) as string)).toEqual({
      title: "Werkzeuge",
      pages: ["./drill.md"],
    });
    expect(output.has(`${root}/other/meta.json`)).toBe(false);
    expect(output.has(`${root}/unlisted.md`)).toBe(false);
    expect(output.get(`${root}/index.md`)).toContain('navigationTitle: "Einstieg"');
    expect(output.get(`${root}/index.md`)).toContain('"path":"docs/public/de/index.md"');
    expect(output.get(`${root}/index.md`)).toContain("[next]: /de/widgets/setup#gerät");
    expect(output.get(`${root}/tools/drill.md`)).toContain("[Zusatz (EN)](/widgets/extras)");
    expect(output.get(`${root}/setup.md`)).toContain("[Vorlage](/widgets/assets/example.yaml)");
    expect(output.has("public/widgets/assets/example.yaml")).toBe(true);
    expect(output.has("public/de/widgets/assets/example.yaml")).toBe(false);

    expect(output.get(`${exports}/widgets.md`)).toContain(
      "https://docs.example.com/de/widgets/setup",
    );
    expect(output.get(`${exports}/llms.txt`)).toContain("/de/widgets/llms.txt");
    expect(output.get(`${exports}/llms.txt`)).not.toContain("gadgets");
    expect(output.get(`${exports}/widgets/llms.txt`)).toContain(
      "[Bohrer](https://docs.example.com/de/widgets/tools/drill)",
    );
    expect(output.get(`${exports}/llms-full.txt`)).toBe(
      output.get(`${exports}/widgets/llms-full.txt`),
    );
    expect(output.get(`${exports}/llms-full.txt`)).toContain("# Willkommen");
    expect(output.get(`${exports}/llms-full.txt`)).not.toContain("# Welcome");
    expect(output.get("content/export/llms-full.txt")).not.toContain("# Willkommen");
    expect(output.get("content/export/widgets/llms.txt")).toContain("[Notes]");
  });

  it("tells a page from the folder of the same name in the sidebar", async () => {
    const widgets = await product("knotum/widgets", {
      "docs/public/manifest.json": JSON.stringify({
        title: "Widgets",
        description: "Example widgets.",
        pages: ["index.md", "tools.md", { folder: "tools", title: "Tools", pages: ["hammer.md"] }],
      }),
      "docs/public/index.md": "# Widgets\n",
      "docs/public/tools.md": "# All tools\n",
      "docs/public/tools/hammer.md": "# Hammer\n",
    });
    const result = generateSite([widgets], site);
    if (!result.ok) throw new Error("expected a site");

    expect(JSON.parse(result.files.get("content/docs/widgets/meta.json") as string).pages).toEqual([
      "./index.md",
      "./tools.md",
      "./tools",
    ]);
  });

  it("gives each page its title, label, title anchor and source as frontmatter", () => {
    const page = text("content/docs/gadgets/index.md");
    const frontmatter = page.slice(4, page.indexOf("\n---\n"));

    expect(frontmatter.split("\n")).toEqual([
      'title: "Assemble your first gadget"',
      'description: "Assemble example gadgets from YAML."',
      'navigationTitle: "Getting started"',
      'titleId: "assemble-your-first-gadget"',
      `source: {"repository":"knotum/gadgets","commit":"${COMMIT}","path":"docs/public/index.md"}`,
    ]);
    expect(text("content/docs/gadgets/assembly.md")).not.toContain("navigationTitle");
    expect(text("content/docs/gadgets/assembly.md")).not.toContain("description:");
  });

  it("links pages and assets by site path on the website and keeps the rest of the source", () => {
    const page = text("content/docs/gadgets/index.md");
    const body = page.slice(page.indexOf("\n---\n") + 6);

    expect(body).toContain("# Assemble your first gadget\n");
    expect(body).toContain("![Wiring diagram](/gadgets/assets/diagram.png)");
    expect(body).toContain("[example definition](/gadgets/assets/example.yaml)");
    expect(body).toContain("[how wiring works](/gadgets/wiring#colour-codes)");
    expect(body).toContain("[the commands](/gadgets/reference/commands#check)");
    expect(body).toContain(`[quickstart](${blob}/README.md#quickstart)`);
    expect(body).toContain(`[draft roadmap](${blob}/docs/public/draft.md)`);
    expect(body).toContain(`[schema]: ${blob}/schema/gadget.v1.json`);
    expect(text("content/docs/gadgets/assembly.md")).toContain('note: "[not a link](missing.md)"');
  });

  it("uses absolute URLs in every export, also for links within a page", () => {
    const entry = text("content/export/gadgets.md");

    expect(entry.startsWith("# Assemble your first gadget\n")).toBe(true);
    expect(entry).toContain("![Wiring diagram](https://docs.example.com/gadgets/assets/diagram.png)");
    expect(entry).toContain("[how wiring works](https://docs.example.com/gadgets/wiring#colour-codes)");
    expect(entry).toContain(`[quickstart](${blob}/README.md#quickstart)`);
    expect(text("content/export/gadgets/assembly.md")).toContain(
      "[part lists](https://docs.example.com/gadgets/assembly#parts)",
    );
    expect(text("content/export/gadgets/reference.md")).toContain(
      "[commands](https://docs.example.com/gadgets/reference/commands)",
    );
  });

  it("lists products in the site index and pages in manifest order in the product index", () => {
    expect(text("content/export/llms.txt")).toBe(
      [
        "# Example Docs",
        "",
        "## Products",
        "",
        "- [Gadgets](https://docs.example.com/gadgets/llms.txt): Assemble example gadgets from YAML.",
        "",
      ].join("\n"),
    );
    expect(text("content/export/gadgets/llms.txt")).toBe(
      [
        "# Gadgets",
        "",
        "> Assemble example gadgets from YAML.",
        "",
        "- [Full text](https://docs.example.com/gadgets/llms-full.txt)",
        "",
        "## Pages",
        "",
        "- [Assemble your first gadget](https://docs.example.com/gadgets)",
        "- [Assembly](https://docs.example.com/gadgets/assembly)",
        "- [Wiring](https://docs.example.com/gadgets/wiring)",
        "- [Reference overview](https://docs.example.com/gadgets/reference)",
        "- [Commands](https://docs.example.com/gadgets/reference/commands)",
        "",
      ].join("\n"),
    );
  });

  it("identifies every page of the full text by its absolute URL, once", () => {
    const full = text("content/export/gadgets/llms-full.txt");
    const urls = [...full.matchAll(/^Page: (.+)$/gm)].map((match) => match[1]);

    expect(urls).toEqual([
      "https://docs.example.com/gadgets",
      "https://docs.example.com/gadgets/assembly",
      "https://docs.example.com/gadgets/wiring",
      "https://docs.example.com/gadgets/reference",
      "https://docs.example.com/gadgets/reference/commands",
    ]);
    expect(full).toContain(`Page: https://docs.example.com/gadgets\n\n${text("content/export/gadgets.md").trimEnd()}\n\n---\n\nPage: `);
    expect(full).not.toContain("draft roadmap](draft.md)");
    expect(text("content/export/llms-full.txt")).toBe(full);
  });

  it("keeps products apart in product exports and joins them in site exports", async () => {
    const widgets = await small("knotum/widgets", { "index.md": "# Widgets\n\nHello.\n" });
    const result = generateSite([gadgets, widgets], site);
    if (!result.ok) throw new Error("expected a site");

    expect(result.files.get("content/export/widgets/llms-full.txt")).toBe(
      "Page: https://docs.example.com/widgets\n\n# Widgets\n\nHello.\n",
    );
    expect(result.files.get("content/export/gadgets/llms-full.txt")).not.toContain("widgets");
    expect(result.files.get("content/export/llms-full.txt")).toContain(
      "\n---\n\nPage: https://docs.example.com/widgets\n",
    );
    expect(result.files.get("content/export/llms.txt")).toContain(
      "- [Widgets](https://docs.example.com/widgets/llms.txt): Example widgets.",
    );
  });

  it("keeps a title as text in index links", async () => {
    const widgets = await small("knotum/widgets", {
      "index.md": "# Widgets\n",
      "init.md": "# `__init__` & `*more*` <https://example.com>\n",
    });
    const result = generateSite([widgets], site);
    if (!result.ok) throw new Error("expected a site");
    const index = result.files.get("content/export/widgets/llms.txt") as string;

    expect(index).toContain(
      "- [\\_\\_init\\_\\_ \\& \\*more\\* https://example.com](https://docs.example.com/widgets/init)",
    );
    // Read as Markdown again, the label is the title.
    const link = fromMarkdown(index.split("\n").at(-2)!).children[0];
    expect(JSON.stringify(link)).toContain('"value":"__init__ & *more* https://example.com"');
  });

  it("closes a code block that a page leaves open before the next page of a full text", async () => {
    const widgets = await small("knotum/widgets", {
      "index.md": "# Widgets\n\n````yaml\nopen: true\n```\n",
      "next.md": "# Next\n\n- ```sh\n  in a list\n",
      "last.md": "# Last\n",
    });
    const result = generateSite([widgets], site);
    if (!result.ok) throw new Error("expected a site");
    const full = result.files.get("content/export/widgets/llms-full.txt") as string;

    expect(full).toContain("open: true\n```\n````\n\n---\n\nPage: https://docs.example.com/widgets/next\n");
    // A block inside a list ends with the list.
    expect(full).toContain("  in a list\n\n---\n\nPage: https://docs.example.com/widgets/last\n");
    expect(
      fromMarkdown(full)
        .children.filter((node) => node.type === "heading")
        .map((node) => node.position?.start.line),
    ).toHaveLength(3);
    // The page itself is exported as it is written.
    expect(result.files.get("content/export/widgets.md")).toBe("# Widgets\n\n````yaml\nopen: true\n```\n");
  });

  it.each([
    ["```\ncode\n```\n", undefined],
    ["~~~\ncode\n~~~~\n", undefined],
    ["    indented\n", undefined],
    ["Text\n", undefined],
    ["```\ncode\n", "```\ncode\n```\n"],
    ["Text\n\n~~~sh\ncode\n```\n\n", "Text\n\n~~~sh\ncode\n```\n~~~\n"],
    ["````", "````\n````\n"],
  ])("closes %j only when it ends in an open code block", (page, closed) => {
    expect(closeOpenFence(page)).toBe(closed ?? page);
  });

  it("escapes brackets of a title in index links and keeps every character in frontmatter", async () => {
    const widgets = await small("knotum/widgets", {
      "index.md": '# Lists [beta] and "quotes": yes\\\\no\n',
    });
    const result = generateSite([widgets], site);
    if (!result.ok) throw new Error("expected a site");

    expect(result.files.get("content/export/widgets/llms.txt")).toContain(
      '- [Lists \\[beta\\] and "quotes": yes\\\\no](https://docs.example.com/widgets)',
    );
    expect(result.files.get("content/docs/widgets/index.md")).toContain(
      'title: "Lists [beta] and \\"quotes\\": yes\\\\no"\n',
    );
  });

  it("rejects a link label that two pages define with different destinations", async () => {
    const widgets = await small("knotum/widgets", {
      "index.md": "# Widgets\n\nSee the [guide].\n\n[guide]: a.md\n",
      "a.md": "# A\n\nSee the [guide] and the [Start].\n\n[Guide]: b.md\n[start]: index.md\n",
      "b.md": "# B\n\nBack to the [start].\n\n[start]: index.md\n",
    });
    const result = generateSite([gadgets, widgets], site);

    expect(result.ok).toBe(false);
    expect(result.ok ? [] : result.findings).toEqual([
      {
        release: widgets.release,
        diagnostics: [
          expect.objectContaining({
            code: "export/ambiguous-label",
            file: "docs/public/a.md",
            line: 5,
            message: expect.stringContaining("knotum/widgets:docs/public/index.md"),
          }),
        ],
      },
    ]);
  });

  it("rejects a link label that two products define with different destinations", async () => {
    const pages = (other: string) => ({
      "index.md": `# Start\n\nSee the [guide].\n\n[guide]: ${other}\n`,
      "a.md": "# A\n",
      "b.md": "# B\n",
    });
    const widgets = await small("knotum/widgets", pages("a.md"));
    const levers = await small("knotum/levers", pages("b.md"));
    const result = generateSite([widgets, levers], site);

    // Each product is fine alone. The site joins both.
    expect(generateSite([levers], site).ok).toBe(true);
    expect(result.ok ? [] : result.findings).toEqual([
      {
        release: levers.release,
        diagnostics: [
          expect.objectContaining({
            code: "export/ambiguous-label",
            file: "docs/public/index.md",
            message: expect.stringContaining("knotum/widgets:docs/public/index.md"),
          }),
        ],
      },
    ]);
  });

  it("generates only the site indexes when no product is pinned", () => {
    const result = generateSite([], site);

    expect(result.ok && [...result.files.keys()]).toEqual([
      "content/export/llms.txt",
      "content/export/llms-full.txt",
    ]);
  });
});

describe("writeSite", () => {
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "product-docs-out-"));
  });
  afterAll(() => rm(root, { recursive: true, force: true }));

  const list = async () =>
    (await readdir(root, { recursive: true, withFileTypes: true }))
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name).slice(root.length + 1))
      .sort();

  it("writes the files and removes what an earlier import published", async () => {
    await mkdir(join(root, "public"), { recursive: true });
    await writeFile(join(root, "public", "robots.txt"), "User-agent: *\n");

    await writeSite(files, root);
    expect(await list()).toEqual([...files.keys(), "public/robots.txt"].sort());
    expect(await readFile(join(root, "public/gadgets/assets/diagram.png"))).toEqual(
      Buffer.from(files.get("public/gadgets/assets/diagram.png") as Uint8Array),
    );

    const widgets = await small("knotum/widgets", { "index.md": "# Widgets\n" });
    const next = generateSite([widgets], site);
    if (!next.ok) throw new Error("expected a site");
    await writeSite(next.files, root);

    expect(await list()).toEqual([...next.files.keys(), "public/robots.txt"].sort());
    // The folder of a product that published assets only is gone too.
    expect(await readdir(join(root, "public"))).toEqual(["robots.txt"]);
  });

  it("removes the assets of every product and nothing else below public", async () => {
    // Whatever an earlier or interrupted run left: no record says what it wrote.
    for (const path of [
      "public/old/assets/stale.png",
      "public/kept/assets/stale.png",
      "public/kept/logo.png",
      "public/kept/images/assets/own.png",
      "public/assets",
      "content/generated.json",
    ]) {
      await mkdir(join(root, path, ".."), { recursive: true });
      await writeFile(join(root, path), "null");
    }

    await writeSite(files, root);

    expect(await list()).toEqual(
      [
        ...files.keys(),
        "public/assets",
        "public/kept/images/assets/own.png",
        "public/kept/logo.png",
        "public/robots.txt",
      ].sort(),
    );
  });

  it("creates the content directory when no product is pinned", async () => {
    const empty = generateSite([], site);
    if (!empty.ok) throw new Error("expected a site");
    await writeSite(empty.files, root);

    expect(await readdir(join(root, "content", "docs"))).toEqual([]);
  });
});

describe("remarkProductPage", () => {
  const prepare = (source: string) => {
    const tree = fromMarkdown(source);
    remarkProductPage()(tree);
    return tree;
  };

  it("gives headings the validated ids and removes the title", () => {
    const source = "<!-- note -->\n\n# Setup\n\n## Setup\n\n> ### Use `code` & more\n\n## Setup\n";
    const tree = prepare(source);
    const ids: unknown[] = [];
    const visit = (node: { type: string; data?: { hProperties?: { id?: unknown } }; children?: unknown[] }) => {
      if (node.type === "heading") ids.push(node.data?.hProperties?.id);
      (node.children as (typeof node)[] | undefined)?.forEach(visit);
    };
    visit(tree);

    // The title keeps the first id, so later headings keep their suffix.
    expect(ids).toEqual(analyzePage(source, "page.md").headings.slice(1).map((heading) => heading.id));
    expect(ids).toEqual(["setup-1", "use-code--more", "setup-2"]);
    expect(tree.children.map((node) => node.type)).toEqual(["html", "heading", "blockquote", "heading"]);
  });

  it("keeps a later H1, which is not the title", () => {
    const tree = prepare("Intro.\n\n# Late\n");

    expect(tree.children.map((node) => node.type)).toEqual(["paragraph", "heading"]);
  });
});
