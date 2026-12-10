import type { NextConfig } from "next";

const API_URL = process.env.API_URL ?? "http://localhost:4000";

const nextConfig: NextConfig = {
  cacheComponents: true, // 'use cache' + cacheTag() (D-018)
  partialPrefetching: true,
  // Payment screenshots go through a server action; the API allows 5 MB.
  experimental: { serverActions: { bodySizeLimit: "6mb" } },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // The browser only ever talks to this app. /api/* is proxied to the NestJS API, so
  // the auth cookies are first-party (same origin) and no CORS is needed.
  // Rewrites run after our own routes, so app/api/auth/renew is served by Next.js.
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API_URL}/api/:path*` }];
  },
};

export default nextConfig;
