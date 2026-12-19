import type { NextConfig } from "next";

// A second layer, should a script ever be slipped into a page. Next.js puts
// small scripts of its own into pages, so those inside a page are allowed.
const policy = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");
const security = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Strict-Transport-Security", value: "max-age=31536000" },
  // The dev server needs more than this to reload pages.
  ...(process.env.NODE_ENV === "production" ? [{ key: "Content-Security-Policy", value: policy }] : []),
];

const nextConfig: NextConfig = {
  headers: async () => [{ source: "/:path*", headers: security }],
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
