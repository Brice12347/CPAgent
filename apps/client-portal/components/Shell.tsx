import type { ReactNode } from 'react';
import styles from './shell.module.css';
import { SignOut } from './SignOut.tsx';
import { Sky } from './Sky.tsx';
import { Wordmark } from './Wordmark.tsx';

type Props = {
  demo: boolean;
  signOut: boolean;
  /** The screens with little to do sit in front of the sky. The working screens leave it out. */
  sky?: 'still' | 'moving';
  /** What is left to do, shown at the right of the bar. */
  status?: ReactNode;
  children: ReactNode;
};

/** The page frame: the bar with the name, what is left and sign-out, then the content. */
export function Shell({ demo, signOut, sky, status, children }: Props) {
  return (
    <>
      {demo ? <DemoNote /> : null}
      <div className={styles.frame} data-sky={sky ? true : undefined}>
        {sky ? <Sky moving={sky === 'moving'} /> : null}
        <header className={styles.bar}>
          <Wordmark className={styles.wordmark} />
          <div className={styles.end}>
            {status}
            {signOut ? <SignOut /> : null}
          </div>
        </header>
        <main className={styles.main}>{children}</main>
      </div>
    </>
  );
}

/** Demo mode is marked plainly, so synthetic data is never mistaken for a real return. */
export function DemoNote() {
  return (
    <p className={styles.demo} role="note">
      Demo with made-up data
    </p>
  );
}
