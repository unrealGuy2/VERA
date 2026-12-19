import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  async rewrites() {
    const backendUrl = process.env.BACKEND_URL ?? "http://127.0.0.1:8000";

    return [
      {
        source: "/api/inspections",
        destination: `${backendUrl}/api/inspections`,
      },
      {
        source: "/api/inspections/:path*",
        destination: `${backendUrl}/api/inspections/:path*`,
      },
      {
        source: "/api/geospatial/:path*",
        destination: `${backendUrl}/api/geospatial/:path*`,
      },
      {
        source: "/api/:path*",
        destination: `${backendUrl}/:path*`,
      },
    ];
  },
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
