/** Security headers for every page of the web apps. */
export const securityHeaders = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'no-referrer' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()' },
];

/** Answers of the API proxy carry client tax data: never cache them. */
export const noStore = [{ key: 'Cache-Control', value: 'no-store' }];
