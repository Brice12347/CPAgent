import Link from 'next/link';
import type { ReactNode } from 'react';
import styles from './shell.module.css';
import { SignOut } from './SignOut.tsx';

type Props = { demo: boolean; signedIn: boolean; here?: 'clients' | 'consent'; children: ReactNode };

/** The page frame: one slim bar with the two places there are, and the work below it. */
export function Shell({ demo, signedIn, here, children }: Props) {
  return (
    <div className={styles.frame}>
      {demo ? (
        <p className={styles.demo} role="note">
          Demo with a made-up practice
        </p>
      ) : null}
      <header className={styles.bar}>
        <span className={styles.wordmark}>
          CPAgent <span className={styles.side}>for CPAs</span>
        </span>
        {signedIn ? (
          <nav className={styles.nav} aria-label="Main">
            <Link href="/" aria-current={here === 'clients' ? 'page' : undefined}>
              Clients
            </Link>
            <Link href="/consent" aria-current={here === 'consent' ? 'page' : undefined}>
              Consent wording
            </Link>
            {demo ? null : <SignOut />}
          </nav>
        ) : null}
      </header>
      <main className={styles.main}>{children}</main>
    </div>
  );
}
