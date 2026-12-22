import type { NextConfig } from "next";

const FAVICONS = {
  preview: "/favicon.preview.svg",
  development: "/favicon.development.svg",
} as const;

function isFaviconEnv(
  value: string | undefined,
): value is keyof typeof FAVICONS {
  return value !== undefined && value in FAVICONS;
}

const env = process.env.VERCEL_ENV ?? process.env.NODE_ENV;
const favicon = isFaviconEnv(env) ? FAVICONS[env] : null;

const config: NextConfig = {
  reactStrictMode: true,
  transpilePackages: ["@pond/ui"],
  poweredByHeader: false,
  /** 90 keeps the small text in captured app scenes sharp. */
  images: {
    qualities: [75, 90],
  },
  /** TypeScript 7 drops the JS compiler API; next build must shell out to tsc. */
  experimental: {
    useTypeScriptCli: true,
    turbopackDetectGlobalVirtualStore: true,
  },
  /** Pages the redesign removed, sent where their readers now go so links and rankings carry over. */
  async redirects() {
    return [
      {
        source: "/developers",
        destination: "https://github.com/raphaelsalaja/pond/wiki/Local-API",
        permanent: true,
      },
      { source: "/design/:path*", destination: "/", permanent: true },
    ];
  },
  async rewrites() {
    if (!favicon) return [];
    return {
      beforeFiles: [{ source: "/favicon.svg", destination: favicon }],
    };
  },
};

export default config;
