'use client';

import { useClerk } from '@clerk/nextjs';

export function SignOut() {
  const { signOut } = useClerk();
  return (
    <button type="button" onClick={() => void signOut({ redirectUrl: '/sign-in' })}>
      Sign out
    </button>
  );
}
