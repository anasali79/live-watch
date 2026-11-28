import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Allow cross-origin iframes for YouTube
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
        ],
      },
    ];
  },
};

export default nextConfig;
