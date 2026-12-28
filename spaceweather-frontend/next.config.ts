import type { NextConfig } from "next";

// The browser always calls same-origin /api/*; Next.js proxies it to FastAPI.
// Locally that is the uvicorn server; on Vercel set BACKEND_URL to the deployed
// backend's HTTPS origin before building. No browser CORS is needed this way.
const BACKEND_URL = (process.env.BACKEND_URL ?? "http://127.0.0.1:8000").replace(/\/+$/, "");

const nextConfig: NextConfig = {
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
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${BACKEND_URL}/api/:path*` }];
  },
};

export default nextConfig;
