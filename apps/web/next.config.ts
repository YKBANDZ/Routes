import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // @routes/shared is consumed as TypeScript source, so Next must compile it.
  transpilePackages: ["@routes/shared"],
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
