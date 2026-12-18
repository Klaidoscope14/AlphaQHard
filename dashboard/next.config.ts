import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The dev server is reached at 127.0.0.1 by our scripts; allow its dev resources.
  allowedDevOrigins: ["127.0.0.1"],
  // Self-contained server build for the container image (docker/dashboard.Dockerfile).
  output: "standalone",
  // The first page visitors saw before the public site existed.
  redirects: async () => [{ source: "/welcome", destination: "/", permanent: false }],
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
