import type { NextConfig } from "next";

const isStaticExport = process.env.STATIC_EXPORT === "1";
const allowedDevOrigins = (process.env.NEXT_ALLOWED_DEV_ORIGINS ?? "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

/** The parser can run on another host; then the app must be able to reach it. */
function parserOrigin(): string {
  try {
    return ` ${new URL(process.env.NEXT_PUBLIC_PARSE_API_URL?.trim() ?? "").origin}`;
  } catch {
    return "";
  }
}

/**
 * Only code and connections of this site work. scripts/prepare-open-next.mjs adds
 * the hash of each inline script after the build, and from then on browsers ignore
 * 'unsafe-inline' for scripts. Styles need it, because React writes style attributes.
 */
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  `connect-src 'self'${parserOrigin()}`,
  "worker-src 'self'",
  "manifest-src 'self'",
  "media-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  // The Freebuff preview panel shows the site in a frame. No other site may.
  "frame-ancestors 'self' https://freebuff.com https://*.freebuff.com",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  { key: "Origin-Agent-Cluster", value: "?1" },
  { key: "Permissions-Policy", value: "camera=(), geolocation=(), payment=(), usb=(), microphone=(self)" },
  { key: "Strict-Transport-Security", value: "max-age=31536000" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  devIndicators: false,
  images: { unoptimized: true },
  ...(allowedDevOrigins.length > 0 ? { allowedDevOrigins } : {}),
  ...(isStaticExport
    ? { output: "export" as const, trailingSlash: true }
    : { headers: () => [{ source: "/:path*", headers: securityHeaders }] }),
};

export default nextConfig;
