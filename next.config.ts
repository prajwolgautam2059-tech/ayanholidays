import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["mongodb", "cloudinary", "bcryptjs", "resend"],
  agentRules: false,
};

export default nextConfig;
