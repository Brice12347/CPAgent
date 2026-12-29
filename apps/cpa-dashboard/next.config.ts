import { noStore, securityHeaders } from '@cpagent/web-kit/headers.ts';
import type { NextConfig } from 'next';

// Demo mode serves synthetic data with no sign-in. It must never run in production.
if (process.env.PORTAL_DEMO && process.env.NODE_ENV === 'production') {
  throw new Error('PORTAL_DEMO is set while NODE_ENV is production. Demo mode is for local development only.');
}

const nextConfig: NextConfig = {
  poweredByHeader: false,
  devIndicators: false,
  // Clerk's SDK telemetry is off: no usage data leaves the dashboard beyond sign-in itself.
  env: { NEXT_PUBLIC_CLERK_TELEMETRY_DISABLED: '1' },
  // Do not write AGENTS.md files into the app.
  agentRules: false,
  experimental: { agentUpgrade: false },
  transpilePackages: ['@cpagent/contracts', '@cpagent/findings', '@cpagent/web-kit'],
  async headers() {
    return [
      { source: '/:path*', headers: [...securityHeaders, { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; base-uri 'none'; form-action 'self'" }] },
      // Pages and answers carry client tax data: nothing may keep a copy.
      { source: '/api/:path*', headers: noStore },
    ];
  },
};

export default nextConfig;
