import type { NextConfig } from 'next';
import pkg from './package.json';

const config: NextConfig = {
  distDir: process.env.NEXT_DIST_DIR || '.next',
  output: 'standalone',
  // Fonts are served from .next/static; the server never reads them.
  outputFileTracingExcludes: { '*': ['src/assets/**'] },
  serverExternalPackages: ['youtubei.js', 'jsdom', 'bgutils-js', '@napi-rs/canvas'],
  images: { unoptimized: true },
  poweredByHeader: false,
  env: { NEXT_PUBLIC_APP_VERSION: pkg.version },
  reactStrictMode: true,
  logging: { browserToTerminal: false },
  agentRules: false,
  // proxy.ts makes Next buffer request bodies and truncate them at 10 MB by default; /api/sync accepts up to 40 MB and answers 413 itself beyond that.
  experimental: { proxyClientMaxBodySize: '41mb' },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'self'; base-uri 'self'; object-src 'none'; form-action 'self'" },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
        ],
      },
    ];
  },
};

export default config;
