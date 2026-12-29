'use client';

import { useAuth } from '@clerk/nextjs';
import Link from 'next/link';
import type { ReactNode } from 'react';

type Props = {
  className?: string;
  /** What the server found. It can be out of date: Clerk's session token lasts a minute. */
  signedIn: boolean;
  visitor: ReactNode;
  client: ReactNode;
};

/** Leads a visitor to sign-in and a signed-in client back to their interview. */
export function StartLink({ className, signedIn, visitor, client }: Props) {
  return (
    <Link href={signedIn ? '/' : '/sign-in'} className={className}>
      {signedIn ? client : visitor}
    </Link>
  );
}

/** The same, corrected in the browser once Clerk has renewed the session. */
export function LiveStartLink(props: Props) {
  const { isLoaded, isSignedIn } = useAuth();
  return <StartLink {...props} signedIn={isLoaded ? isSignedIn : props.signedIn} />;
}

/** Text that differs for a visitor and a signed-in client. */
export function LiveText({ signedIn, visitor, client }: Omit<Props, 'className'>) {
  const auth = useAuth();
  return (auth.isLoaded ? auth.isSignedIn : signedIn) ? client : visitor;
}
