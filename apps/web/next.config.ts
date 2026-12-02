import type { NextConfig } from "next";
import path from "path";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  output: "standalone", // smallest production image (see apps/web/Dockerfile)
  outputFileTracingRoot: path.join(__dirname, "../.."),
};

export default nextConfig;
