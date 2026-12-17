import * as path from "path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  turbopack: {
    root: path.resolve(process.cwd()),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // Production asset caching: versioned Next.js static assets are cached
  // aggressively by browsers/CDNs. HTML is not cached here (handled by the
  // reverse proxy / Next.js ISR where applicable).
  async headers() {
    return [
      {
        source: "/_next/static/:path*",
        headers: [
          { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
        ],
      },
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Strict-Transport-Security",
            value: "max-age=31536000; includeSubDomains",
          },
          // Content-Security-Policy is set per-request with a nonce in
          // src/proxy.ts (production: strict, no unsafe-inline/unsafe-eval).
          // Setting a static CSP here would conflict with the per-request one.
        ],
      },
    ];
  },
};

export default nextConfig;
