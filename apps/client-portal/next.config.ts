import type { NextConfig } from 'next';

// Demo mode serves synthetic data with no sign-in. It must never run in production.
if (process.env.PORTAL_DEMO && process.env.NODE_ENV === 'production') {
  throw new Error('PORTAL_DEMO is set while NODE_ENV is production. Demo mode is for local development only.');
}

const securityHeaders = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'no-referrer' },
  {
    key: 'Permissions-Policy',
    value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()',
  },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  devIndicators: false,
  // Clerk's SDK telemetry is off: no usage data leaves the portal beyond sign-in itself.
  env: { NEXT_PUBLIC_CLERK_TELEMETRY_DISABLED: '1' },
  // Do not write AGENTS.md files into the app.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
    // Next.js cuts bodies off at 10 MB before a route sees them, and a cut-off file looks whole. A
    // little more than our own limit (lib/documents.ts) lets the upload route refuse it instead.
    proxyClientMaxBodySize: '11mb',
  },
  transpilePackages: ['@cpagent/contracts'],
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
      // Responses from the API proxy carry client tax data: never cache them.
      { source: '/api/:path*', headers: [{ key: 'Cache-Control', value: 'no-store' }] },
    ];
  },
};

export default nextConfig;
