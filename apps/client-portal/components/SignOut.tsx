'use client';

import { useClerk } from '@clerk/nextjs';
import { ui } from './ui.tsx';

export function SignOut() {
  const { signOut } = useClerk();
  return (
    <button type="button" className={ui.quiet} onClick={() => void signOut({ redirectUrl: '/sign-in' })}>
      Sign out
    </button>
  );
}
