#!/usr/bin/env node
// Checks that a running site serves what product-docs.json pins: the health
// report, the pages and the Markdown and AI exports of every product.
//
//   node scripts/check-site.mjs <base-url> [pin-file]
//
// CI runs it against the container image. It also works against a
// deployment or a local server, and needs nothing but Node.js.
import { readFile } from "node:fs/promises";

const [base, pinFile = new URL("../product-docs.json", import.meta.url)] = process.argv.slice(2);
if (!base) {
  console.error("usage: node scripts/check-site.mjs <base-url> [pin-file]");
  process.exit(2);
}

const origin = base.replace(/\/+$/, "");
const pins = JSON.parse(await readFile(pinFile, "utf8")).products;
let failures = 0;

function check(description, passed, detail = "") {
  if (!passed) failures += 1;
  console.log(`${passed ? "ok  " : "FAIL"}  ${description}${passed || !detail ? "" : `: ${detail}`}`);
}

async function get(path, headers = {}) {
  try {
    const response = await fetch(origin + path, {
      headers,
      redirect: "manual",
      signal: AbortSignal.timeout(30_000),
    });
    return {
      status: response.status,
      type: response.headers.get("content-type") ?? "",
      cache: response.headers.get("cache-control") ?? "",
      text: await response.text(),
    };
  } catch (cause) {
    return { status: 0, type: "", cache: "", text: String(cause) };
  }
}

/** Paths of the links to this site in an index, whatever its public origin is. */
function linkedPaths(index) {
  return [...index.matchAll(/\]\(https?:\/\/[^/)\s]+([^)\s]*)\)/g)].map((match) => match[1]);
}

const health = await get("/health");
let report;
try {
  report = JSON.parse(health.text);
} catch {
  report = undefined;
}
check("GET /health answers 200 and is not cached", health.status === 200 && health.cache.includes("no-store"), `${health.status} ${health.cache}`);
check('the health report has the status "ok"', report?.status === "ok", health.text.slice(0, 200));
const expected = pins.map(({ repository, commit, version }) => ({ repository, commit, version: version ?? null }));
check(
  "the health report names every pinned commit and version",
  JSON.stringify(report?.products) === JSON.stringify(expected),
  `expected ${JSON.stringify(expected)}, got ${JSON.stringify(report?.products)}`,
);

const home = await get("/");
check("GET / answers 200", home.status === 200, String(home.status));
const siteIndex = await get("/llms.txt");
check("GET /llms.txt answers 200 as text", siteIndex.status === 200 && siteIndex.type.startsWith("text/plain"), `${siteIndex.status} ${siteIndex.type}`);
const siteFull = await get("/llms-full.txt");
check("GET /llms-full.txt answers 200 as text", siteFull.status === 200 && siteFull.type.startsWith("text/plain"), `${siteFull.status} ${siteFull.type}`);

for (const { repository, commit } of pins) {
  const product = repository.split("/")[1];
  check(`the start page links /${product}`, home.text.includes(`href="/${product}"`));
  check(`/llms.txt links the index of ${product}`, linkedPaths(siteIndex.text).includes(`/${product}/llms.txt`));

  const index = await get(`/${product}/llms.txt`);
  check(`GET /${product}/llms.txt answers 200 as text`, index.status === 200 && index.type.startsWith("text/plain"), `${index.status} ${index.type}`);
  const pages = linkedPaths(index.text).filter((path) => !path.endsWith(".txt"));
  check(`the index of ${product} lists its pages`, pages.length > 0 && pages[0] === `/${product}`, pages.join(" "));

  const full = await get(`/${product}/llms-full.txt`);
  check(`GET /${product}/llms-full.txt answers 200 as text`, full.status === 200 && full.type.startsWith("text/plain"), `${full.status} ${full.type}`);

  for (const path of pages) {
    const page = await get(path);
    const headings = page.text.match(/<h1[\s>]/g)?.length ?? 0;
    check(`GET ${path} answers 200 as HTML with one h1`, page.status === 200 && page.type.startsWith("text/html") && headings === 1, `${page.status} ${page.type}, ${headings} h1`);
    // The health report repeats the pin file. The source link of a page
    // proves which commit the content was imported from.
    check(`${path} links its source at the pinned commit`, page.text.includes(`https://github.com/${repository}/blob/${commit}/`));

    const markdown = await get(`${path}.md`);
    check(`GET ${path}.md answers 200 as Markdown`, markdown.status === 200 && markdown.type.startsWith("text/markdown"), `${markdown.status} ${markdown.type}`);
    const negotiated = await get(path, { Accept: "text/markdown" });
    check(`GET ${path} with "Accept: text/markdown" answers with the same Markdown`, negotiated.status === 200 && negotiated.text === markdown.text, String(negotiated.status));
    check(
      `both full texts contain ${path}`,
      [full, siteFull].every(({ text }) => new RegExp(`^Page: https?://[^/\\s]+${path}$`, "m").test(text)),
    );
  }

  const missing = await get(`/${product}/no-such-page`);
  check(`GET /${product}/no-such-page answers 404`, missing.status === 404, String(missing.status));
  const search = await get(`/api/search?query=${product}`);
  let results;
  try {
    results = JSON.parse(search.text);
  } catch {
    results = undefined;
  }
  check(`the search finds "${product}"`, search.status === 200 && Array.isArray(results) && results.length > 0, `${search.status}, ${results?.length ?? "no"} results`);
}

console.log(failures === 0 ? "All checks passed." : `${failures} checks failed.`);
process.exit(failures === 0 ? 0 : 1);
