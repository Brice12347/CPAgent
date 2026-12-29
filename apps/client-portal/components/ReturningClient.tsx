'use client';

import { useAuth } from '@clerk/nextjs';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/**
 * Takes a client who is still signed in from the landing page to their interview. Clerk's session
 * token lasts a minute, so after a break the server sees an expired one and shows the landing page.
 * Clerk renews it in the browser; the page is then loaded again with the new token.
 */
export function ReturningClient() {
  const { isSignedIn, getToken } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (!isSignedIn) return;
    void getToken().then((token) => {
      if (token) router.refresh();
    });
    // Once per sign-in: getToken and router may change identity between renders.
  }, [isSignedIn]);
  return null;
}
