import { readFileSync } from "node:fs";
import { createMDX } from "fumadocs-mdx/next";

const withMDX = createMDX();

// URL prefixes of the pinned products. `pnpm product-docs import` validates
// this file before the build starts.
const pins = JSON.parse(
  readFileSync(new URL("./product-docs.json", import.meta.url), "utf8"),
);
const products = pins.products
  .map(({ repository }) => repository.split("/")[1])
  .join("|");

/** @type {import('next').NextConfig} */
const config = {
  reactStrictMode: true,
  // A self-contained server in .next/standalone, which the Dockerfile copies.
  output: "standalone",
  async rewrites() {
    if (!products) return [];

    return [
      // Markdown of the entry page, such as /sheetsmith.md
      {
        source: `/:product(${products}).md`,
        destination: "/llms.mdx/:product.md",
      },
      {
        source: `/:product(${products})/:path*.md`,
        destination: "/llms.mdx/:product/:path*.md",
      },
      {
        source: `/:product(${products})/:file(llms|llms-full).txt`,
        destination: "/llms.mdx/:product/:file.txt",
      },
    ];
  },
  async headers() {
    if (!products) return [];

    return [
      {
        // Assets come from product repositories. Browsers must not guess
        // another type for them.
        source: `/:product(${products})/assets/:path*`,
        headers: [{ key: "X-Content-Type-Options", value: "nosniff" }],
      },
      {
        // Formats that are published as downloads only.
        source: `/:product(${products})/assets/:path*.:extension(pdf|yaml|yml|json|csv|txt)`,
        headers: [{ key: "Content-Disposition", value: "attachment" }],
      },
    ];
  },
};

export default withMDX(config);
