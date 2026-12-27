// A static site: every page is written at build time from the data bundle in
// public/data, so it can be served from any file host with no server.
const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

/** @type {import('next').NextConfig} */
export default {
  output: "export",
  trailingSlash: true,
  basePath,
  images: { unoptimized: true },
  reactStrictMode: true,
  transpilePackages: ["@aguas/proof"]
};
