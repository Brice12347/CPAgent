'use client';

import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { loadProblem } from '../lib/wording.ts';
import styles from './ui.module.css';

/** For components that run in the browser. One rendered on the server gets no names from here: it imports ui.module.css itself. */
export { styles as ui };

const never = () => () => {};
/**
 * A moment in the reader's own time zone. The server does not know it, so the page is sent with UTC
 * and put right in the browser.
 */
export function When({ iso, time = false }: { iso: string; time?: boolean }) {
  const zone = useSyncExternalStore(never, () => Intl.DateTimeFormat().resolvedOptions().timeZone, () => 'UTC');
  const text = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', ...(time ? { hour: 'numeric', minute: '2-digit' } : {}), timeZone: zone }).format(new Date(iso));
  return <time dateTime={iso}>{text}</time>;
}

/**
 * For a control that opens something in its place. When that closes and leaves the keyboard focus
 * nowhere, the focus goes back to the control.
 */
export function useOpener<T extends HTMLElement = HTMLButtonElement>(open: boolean) {
  const opener = useRef<T>(null);
  const was = useRef(open);
  useEffect(() => {
    if (was.current && !open && (document.activeElement === null || document.activeElement === document.body)) opener.current?.focus();
    was.current = open;
  }, [open]);
  return opener;
}

/**
 * A control that is switched off while something is sent loses the keyboard focus. Call the result
 * before sending: the focus comes back afterwards, unless it has gone somewhere else.
 */
export function useKeepFocus(busy: boolean): () => void {
  const from = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (busy || !from.current) return;
    if (from.current.isConnected && document.activeElement === document.body) from.current.focus();
    from.current = null;
  }, [busy]);
  return () => {
    from.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  };
}

/** Moves the focus to a heading, when what had it is gone from the page. */
export const focusOn = (id: string) => document.getElementById(id)?.focus();

/** A part of the page that did not load. It never looks like "there is nothing". */
export function NotLoaded({ what, error }: { what: string; error: string }) {
  return (
    <p className={styles.notLoaded} role="alert">
      <strong>{what} could not be loaded.</strong> {loadProblem(error)} Reload the page to try again.
    </p>
  );
}

export function Problem({ children }: { children: ReactNode }) {
  return children ? (
    <p className={styles.error} role="alert">
      {children}
    </p>
  ) : null;
}
