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
  async redirects() {
    return [{ source: "/en/:path*", destination: "/:path*", permanent: true }];
  },
  async rewrites() {
    if (!products) return [];

    return [
      { source: "/de/:file(llms|llms-full).txt", destination: "/llms.mdx/de/:file.txt" },
      ...["", "/de"].flatMap((prefix) => [
        {
          source: `${prefix}/:product(${products}).md`,
          destination: `/llms.mdx${prefix}/:product.md`,
        },
        {
          source: `${prefix}/:product(${products})/:path*.md`,
          destination: `/llms.mdx${prefix}/:product/:path*.md`,
        },
        {
          source: `${prefix}/:product(${products})/:file(llms|llms-full).txt`,
          destination: `/llms.mdx${prefix}/:product/:file.txt`,
        },
      ]),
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
