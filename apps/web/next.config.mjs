/** @type {import('next').NextConfig} */
const apiProxyUrl = process.env.API_PROXY_URL?.replace(/\/$/, '');

const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  output: 'standalone',
  async rewrites() {
    // Keeps browser requests on the same origin so the httpOnly refresh cookie
    // (SameSite=Strict) is first-party. Used by the Render web service.
    if (!apiProxyUrl) return [];
    return [
      {
        source: '/api/v1/:path*',
        destination: `${apiProxyUrl}/api/v1/:path*`,
      },
    ];
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=()' },
        ],
      },
    ];
  },
};

export default nextConfig;
