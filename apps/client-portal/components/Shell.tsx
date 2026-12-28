import type { ReactNode } from 'react';
import styles from './shell.module.css';
import { SignOut } from './SignOut.tsx';

/** The page frame: a quiet top bar, an optional status chip in the middle, and the content. */
export function Shell({ demo, signOut, status, children }: { demo: boolean; signOut: boolean; status?: ReactNode; children: ReactNode }) {
  return (
    <div className={styles.frame}>
      {demo ? (
        <p className={styles.demo} role="note">
          Demo data
        </p>
      ) : null}
      <header className={styles.bar}>
        <span className={styles.wordmark}>CPAgent</span>
        <div className={styles.status}>{status}</div>
        <div className={styles.end}>{signOut ? <SignOut /> : null}</div>
      </header>
      <main className={styles.main}>{children}</main>
    </div>
  );
}
