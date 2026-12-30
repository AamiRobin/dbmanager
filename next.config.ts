import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  experimental: {
    agentFeedback: true,
  },
  output: "standalone",
  serverExternalPackages: [
    "better-sqlite3",
    "pg",
    "mysql2",
    "mongodb",
    "ioredis",
    "@libsql/client",
  ],
  outputFileTracingIncludes: {
    "/*": [
      "./node_modules/better-sqlite3/build/**/*",
      "./node_modules/better-sqlite3/prebuilds/**/*",
    ],
  },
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
