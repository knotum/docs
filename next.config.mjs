import { createMDX } from "fumadocs-mdx/next";

const withMDX = createMDX();

/** @type {import('next').NextConfig} */
const config = {
  reactStrictMode: true,
  async rewrites() {
    return [
      {
        source: "/:product(sheetsmith|api)/:path*.md",
        destination: "/llms.mdx/:product/:path*.md",
      },
      {
        source: "/:product(sheetsmith|api)/:file(llms|llms-full).txt",
        destination: "/llms.mdx/:product/:file.txt",
      },
    ];
  },
};

export default withMDX(config);
