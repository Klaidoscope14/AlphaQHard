import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The dev server is reached at 127.0.0.1 by our scripts; allow its dev resources.
  allowedDevOrigins: ["127.0.0.1"],
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
