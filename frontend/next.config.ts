import type { NextConfig } from "next";
const config: NextConfig = {
  devIndicators: false,
  ...(process.env.NEXT_PUBLIC_WORKSPACE === "hosted"
    ? {
        output: "export" as const,
        images: { unoptimized: true },
      }
    : {
        async rewrites() {
          return ["/api/auth/:path*", "/mission-api/:path*"].map((source) => ({
            source,
            destination: "http://127.0.0.1:3173" + source,
          }));
        },
      }),
  turbopack: {
    rules: { "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" } },
  },
};
export default config;
