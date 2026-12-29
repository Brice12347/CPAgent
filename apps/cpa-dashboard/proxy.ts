import { clerkMiddleware } from '@clerk/nextjs/server';
import { isDemo } from '@cpagent/web-kit/demo.ts';
import { NextResponse } from 'next/server';
import type { NextFetchEvent, NextRequest } from 'next/server';

/**
 * Sets up the Clerk session for every request. The checks themselves live where the data is read:
 * without a session a page leads to sign-in and loads nothing, and every API route answers 401
 * (packages/web-kit/src/api.ts).
 */
const clerk = clerkMiddleware({ signInUrl: '/sign-in' });

export function proxy(req: NextRequest, event: NextFetchEvent) {
  // Demo mode serves synthetic data with no sign-in, in development only (isDemo throws in production).
  if (isDemo()) return NextResponse.next();
  return clerk(req, event);
}

export const config = {
  matcher: [
    // Skip Next.js internals and static files, unless found in search params.
    '/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)',
    '/api(.*)',
  ],
};
