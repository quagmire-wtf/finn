import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Smaller runtime image for Docker (see Dockerfile).
  output: "standalone",
};

export default nextConfig;
