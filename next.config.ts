import type { NextConfig } from "next";

const isStaticExport = process.env.STATIC_EXPORT === "1";
const allowedDevOrigins = (process.env.NEXT_ALLOWED_DEV_ORIGINS ?? "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

const nextConfig: NextConfig = {
  reactStrictMode: true,
  devIndicators: false,
  images: { unoptimized: true },
  ...(allowedDevOrigins.length > 0 ? { allowedDevOrigins } : {}),
  ...(isStaticExport ? { output: "export" as const, trailingSlash: true } : {}),
};

export default nextConfig;
