/**
 * Demo mode: synthetic fixtures with no sign-in and no service calls, for local visual review.
 * It is on only when PORTAL_DEMO=1 and NODE_ENV is development, and it refuses to run in production.
 */
export function isDemo(): boolean {
  const flag = process.env['PORTAL_DEMO'];
  if (!flag) return false;
  if (process.env['NODE_ENV'] === 'production') {
    throw new Error('PORTAL_DEMO is set while NODE_ENV is production. Demo mode is for local development only.');
  }
  return flag === '1' && process.env['NODE_ENV'] === 'development';
}
