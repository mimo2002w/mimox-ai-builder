import * as path from "path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  turbopack: {
    // Pin the root to this app directory: without it Next infers the root
    // from the lockfile search and, when a stray lockfile sits in the home
    // directory, watches the ENTIRE home dir.
    root: path.resolve(process.cwd()),
    // Project workspaces live outside the app directory (root-level
    // mimox-workspaces/), so they never trigger the Next.js/Turbopack
    // watcher and cannot destabilise the platform on port 3200.
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
