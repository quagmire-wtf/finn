import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Smaller runtime image for Docker (see Dockerfile).
  output: "standalone",
  // Allow next dev when the desk is opened via LAN / Bonjour hosts.
  allowedDevOrigins: ["localhost", "127.0.0.1", "*.local"],
};

export default nextConfig;
