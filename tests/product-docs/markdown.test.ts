import { describe, expect, it } from "vitest";
import {
  analyzePage,
  headingIds,
  type PageAnalysis,
} from "@/lib/product-docs/markdown";

const FILE = "docs/public/guide.md";

function analyze(source: string): PageAnalysis {
  return analyzePage(source, FILE);
}

function codes(analysis: PageAnalysis): string[] {
  return analysis.diagnostics.map((d) => `${d.severity}:${d.code}`);
}

/** Text that each destination range covers in the analysed source. */
function destinations(analysis: PageAnalysis): (string | undefined)[] {
  return analysis.links.map((link) =>
    link.range ? analysis.source.slice(link.range.start, link.range.end) : undefined,
  );
}

describe("analyzePage titles", () => {
  it("uses the opening ATX H1 as plain-text title", () => {
    const analysis = analyze("# Build *your* `first` worksheet\n\nText.\n");

    expect(analysis.title).toBe("Build your first worksheet");
    expect(analysis.diagnostics).toEqual([]);
  });

  it("accepts a setext H1", () => {
    expect(analyze("Getting started\n===============\n\nText.\n").title).toBe(
      "Getting started",
    );
  });

  it("allows HTML comments and link definitions before the H1", () => {
    const analysis = analyze(
      "<!-- markdownlint-disable MD041 -->\n\n[ref]: other.md\n\n# Title\n",
    );

    expect(analysis.title).toBe("Title");
    expect(analysis.diagnostics).toEqual([]);
  });

  it("rejects a page without an H1", () => {
    const analysis = analyze("## Section\n\nText.\n");

    expect(analysis.title).toBeUndefined();
    expect(codes(analysis)).toEqual(["error:page/missing-title"]);
    expect(analysis.diagnostics[0]).toMatchObject({ file: FILE, line: 1 });
  });

  it("rejects an empty page", () => {
    expect(codes(analyze(""))).toEqual(["error:page/missing-title"]);
  });

  it("rejects an H1 without text", () => {
    expect(codes(analyze("#\n\nText.\n"))).toEqual(["error:page/missing-title"]);
  });

  it("rejects content before the first H1", () => {
    const analysis = analyze("Intro paragraph.\n\n# Title\n");

    expect(analysis.title).toBeUndefined();
    expect(codes(analysis)).toEqual(["error:page/title-not-first"]);
    expect(analysis.diagnostics[0]).toMatchObject({ line: 1, column: 1 });
  });

  it("rejects frontmatter", () => {
    const analysis = analyze("---\ntitle: Start\n---\n\n# Start\n");

    expect(codes(analysis)).toContain("error:page/frontmatter");
  });

  it("warns about further H1 headings", () => {
    const analysis = analyze("# Title\n\nText.\n\n# Another\n");

    expect(analysis.title).toBe("Title");
    expect(codes(analysis)).toEqual(["warning:page/multiple-h1"]);
    expect(analysis.diagnostics[0]?.line).toBe(5);
  });
});

describe("analyzePage headings", () => {
  it("assigns GitHub anchor ids", () => {
    const analysis = analyze(
      [
        "# Text, math and gaps",
        "## Formulas",
        "## Formulas",
        "### The `check` command",
        "## Über uns",
        "> ## Quoted heading",
      ].join("\n\n"),
    );

    expect(analysis.headings.map((h) => [h.depth, h.id])).toEqual([
      [1, "text-math-and-gaps"],
      [2, "formulas"],
      [2, "formulas-1"],
      [3, "the-check-command"],
      [2, "über-uns"],
      [2, "quoted-heading"],
    ]);
  });

  it("derives ids from the raw text like GitHub and Fumadocs", () => {
    const analysis = analyze(
      "# Setup ![icon](assets/a.png)\n\n## A  B\n\nFoo\nBar\n---\n",
    );

    expect(analysis.headings.map((h) => [h.text, h.id])).toEqual([
      ["Setup", "setup-"],
      ["A B", "a--b"],
      ["Foo Bar", "foobar"],
    ]);
    expect(analysis.title).toBe("Setup");
  });

  it("exposes anchor ids for repository Markdown files", () => {
    expect(headingIds("# Readme\n\n## Quickstart\n\n## Quickstart\n")).toEqual(
      new Set(["readme", "quickstart", "quickstart-1"]),
    );
  });
});

describe("analyzePage HTML", () => {
  it.each([
    ["an HTML block", "# T\n\n<div>Box</div>\n"],
    ["inline HTML", "# T\n\nLine<br>break\n"],
    ["a script", "# T\n\n<script>alert(1)</script>\n"],
    ["an image tag", '# T\n\n<img src="assets/a.png">\n'],
    ["a comment with HTML", "# T\n\n<!-- note --><b>x</b>\n"],
  ])("rejects %s", (_name, source) => {
    expect(codes(analyze(source))).toEqual(["error:page/raw-html"]);
  });

  it("allows HTML comments anywhere", () => {
    expect(analyze("# T\n\nText <!-- inline --> here.\n\n<!--\nblock\n-->\n").diagnostics).toEqual([]);
  });

  it("ignores HTML inside code", () => {
    expect(analyze("# T\n\n`<br>`\n\n```html\n<div></div>\n```\n").diagnostics).toEqual([]);
  });
});

describe("analyzePage links", () => {
  it("collects inline links and images with their destination ranges", () => {
    const analysis = analyze(
      '# T\n\nSee [math](text-math.md#formulas "Formulas") and ![Plot](assets/plot.png).\n',
    );

    expect(analysis.links).toMatchObject([
      { kind: "link", url: "text-math.md#formulas", uses: ["link"], line: 3, column: 5 },
      { kind: "image", url: "assets/plot.png", uses: ["image"], line: 3 },
    ]);
    expect(destinations(analysis)).toEqual(["text-math.md#formulas", "assets/plot.png"]);
  });

  it("decodes escapes but keeps the raw range", () => {
    const analysis = analyze("# T\n\n[a](a\\_b.md) [b](<with space.md>) [c](caf&eacute;.md)\n");

    expect(analysis.links.map((l) => l.url)).toEqual([
      "a_b.md",
      "with space.md",
      "café.md",
    ]);
    expect(destinations(analysis)).toEqual(["a\\_b.md", "with space.md", "caf&eacute;.md"]);
  });

  it("records definitions with the uses of their references", () => {
    const analysis = analyze(
      [
        "# T",
        "[Guide][guide], ![Logo][logo], [again][LOGO] and [unused] text.",
        "[guide]: authoring.md",
        "[logo]: assets/logo.png",
        "[spare]: spare.md",
      ].join("\n\n"),
    );

    expect(analysis.links.map((l) => [l.kind, l.url, l.uses])).toEqual([
      ["definition", "authoring.md", ["link"]],
      ["definition", "assets/logo.png", ["image", "link"]],
      ["definition", "spare.md", []],
    ]);
    expect(destinations(analysis)).toEqual(["authoring.md", "assets/logo.png", "spare.md"]);
  });

  it("marks autolinks and literals, which have no destination to rewrite", () => {
    const analysis = analyze("# T\n\n<https://example.com/a> and www.example.org\n");

    expect(analysis.links.map((l) => [l.kind, l.url, l.range])).toEqual([
      ["autolink", "https://example.com/a", undefined],
      ["literal", "http://www.example.org", undefined],
    ]);
  });

  it("keeps empty destinations as links without a range", () => {
    const analysis = analyze("# T\n\n[a]() [b](<>)\n");

    expect(analysis.links.map((l) => [l.kind, l.url, l.range])).toEqual([
      ["link", "", undefined],
      ["link", "", undefined],
    ]);
  });

  it("finds both the image and the link of a linked image", () => {
    const analysis = analyze("# T\n\n[![Preview](assets/a.png)](assets/a.pdf)\n");

    expect(analysis.links.map((l) => [l.kind, l.url])).toEqual([
      ["link", "assets/a.pdf"],
      ["image", "assets/a.png"],
    ]);
    expect(destinations(analysis)).toEqual(["assets/a.pdf", "assets/a.png"]);
  });

  it("ignores link syntax in code", () => {
    const analysis = analyze(
      "# T\n\nUse `[text](https://…)` here.\n\n```md\n[x](missing.md)\n```\n\n    [y](indented.md)\n",
    );

    expect(analysis.links).toEqual([]);
  });

  it("finds links in headings, tables, lists and footnotes", () => {
    const analysis = analyze(
      [
        "# [Title](a.md)",
        "| A | B |\n| - | - |\n| [b](b.md) | c |",
        "- [c](c.md)",
        "Note[^1].",
        "[^1]: See [d](d.md).",
      ].join("\n\n"),
    );

    expect(analysis.links.map((l) => l.url)).toEqual(["a.md", "b.md", "c.md", "d.md"]);
    expect(analysis.title).toBe("Title");
  });

  it("keeps ranges exact with CRLF, tabs, astral characters and a BOM", () => {
    const source = "\uFEFF# T 🧪\r\n\r\n- 😀\t[a](one.md)\r\n\r\n[b]:\ttwo.md\r\n\r\n[x][b]\r\n";
    const analysis = analyze(source);

    expect(analysis.source.startsWith("#")).toBe(true);
    expect(destinations(analysis)).toEqual(["one.md", "two.md"]);
  });
});

describe("analyzePage after review", () => {
  it.each([
    "<!-- a --!><img src=x onerror=alert(1)> -->",
    "<!--><img src=x onerror=alert(1)>-->",
    "<!---><script>alert(1)</script>-->",
    "<!-- a --><script>x</script><!-- b -->",
    "<!-- never closed",
    "Text <!-- a --!><b>bold</b> --> text.",
  ])("rejects markup that only looks like a comment: %s", (html) => {
    expect(codes(analyze(`# T\n\n${html}\n`))).toEqual(["error:page/raw-html"]);
  });

  it("still allows an empty comment", () => {
    expect(analyze("# T\n\n<!---->\n").diagnostics).toEqual([]);
  });

  it("rejects a comment inside a heading", () => {
    const analysis = analyze("# Title <!-- omit in toc -->\n\n## Setup <!-- note -->\n");

    expect(analysis.title).toBe("Title");
    expect(codes(analysis)).toEqual([
      "error:page/heading-comment",
      "error:page/heading-comment",
    ]);
  });

  it("treats an H1 that only holds a comment as a missing title", () => {
    const analysis = analyze("# <!-- x -->\n");

    expect(analysis.title).toBeUndefined();
    expect(codes(analysis)).toContain("error:page/missing-title");
  });

  it("reads a line break in a title as a space", () => {
    expect(analyze("Foo\\\nBar\n===\n").title).toBe("Foo Bar");
  });

  it("rejects TOML-style frontmatter", () => {
    expect(codes(analyze("+++\ntitle = 'x'\n+++\n\n# T\n"))).toContain(
      "error:page/frontmatter",
    );
  });

  it("gives literals the position of their paragraph", () => {
    const analysis = analyze("<!-- c -->\n\n# T\n\nSee www.example.com today.\n");

    expect(analysis.links).toEqual([
      expect.objectContaining({ kind: "literal", url: "http://www.example.com", line: 5 }),
    ]);
  });

  it("uses only the first definition of a label", () => {
    const analysis = analyze("# T\n\n[x]\n\n[x]: ok.md\n[X]: gone.md\n");

    expect(analysis.links.map((link) => link.url)).toEqual(["ok.md"]);
    expect(analysis.diagnostics.map((d) => [d.code, d.line])).toEqual([
      ["page/duplicate-definition", 6],
    ]);
  });

  it("keeps an image without a destination as an image", () => {
    expect(analyze("# T\n\n![x]()\n").links).toEqual([
      expect.objectContaining({ kind: "image", url: "", uses: ["image"] }),
    ]);
  });

  it("ignores frontmatter and a byte order mark in repository files", () => {
    expect([...headingIds("\uFEFF---\nname: Setup\n---\n\n# Setup\n")]).toEqual(["setup"]);
    expect([...headingIds("\uFEFF# Setup\n")]).toEqual(["setup"]);
  });
});
