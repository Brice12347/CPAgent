'use client';

import { useState } from 'react';
import type { ReactNode } from 'react';
import { ui, useOpener } from './ui.tsx';

/**
 * Renews the sign-in before the file is asked for. With one that has run out, Clerk would lead the
 * new tab over its own site first, and the file opens only from a link on this one.
 */
function renewSignIn() {
  const { Clerk } = window as { Clerk?: { session?: { getToken(o: { skipCache: boolean }): Promise<unknown> } | null } };
  // If it fails, the tab says what to do.
  Clerk?.session?.getToken({ skipCache: true }).catch(() => {});
}

/** React focuses only form controls by itself. */
const focusLink = (link: HTMLAnchorElement | null) => link?.focus();

/** Opens a file with private details in full, in a tab of its own, after saying what it shows. */
export function PrivateFile({ href, label, action, children }: { href: string; label: string; action: string; /** What the file shows, and what happens when it is opened. */ children: ReactNode }) {
  const [warned, setWarned] = useState(false);
  const opener = useOpener(warned);
  return warned ? (
    <div role="group" aria-label={label}>
      <p>{children}</p>
      <div className={ui.buttons}>
        {/* A plain link in its own tab: the file never becomes part of this page. */}
        <a className={ui.secondary} href={href} target="_blank" rel="noopener noreferrer" ref={focusLink} onClick={() => setTimeout(() => setWarned(false), 0)}>
          {action}
        </a>
        <button type="button" className={ui.quiet} onClick={() => setWarned(false)}>
          Cancel
        </button>
      </div>
    </div>
  ) : (
    <button
      ref={opener}
      type="button"
      className={ui.quiet}
      onClick={() => {
        renewSignIn();
        setWarned(true);
      }}
    >
      {label}
    </button>
  );
}
