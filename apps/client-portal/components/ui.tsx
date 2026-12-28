import type { ReactNode } from 'react';
import styles from './ui.module.css';

export { styles as ui };

/** A serif headline whose first word is set in italic, for example "*Enter* your invitation code". */
export function Headline({ lead, rest, as = 'h1', id }: { lead: string; rest: string; as?: 'h1' | 'h2'; id?: string }) {
  const Tag = as;
  return (
    <Tag className={styles.headline} id={id}>
      <em>{lead}</em> {rest}
    </Tag>
  );
}

export function ArrowRight() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M3 8h10M9 4l4 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ArrowUp() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M8 13V3M4 7l4-4 4 4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** The agent's mark: a small four-point star, the one accent in the palette. */
export function Spark() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 .75C8.6 5.1 10.9 7.4 15.25 8 10.9 8.6 8.6 10.9 8 15.25 7.4 10.9 5.1 8.6.75 8 5.1 7.4 7.4 5.1 8 .75Z" fill="currentColor" />
    </svg>
  );
}

export function LockIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="3.25" y="7" width="9.5" height="6.5" rx="1.5" stroke="currentColor" strokeWidth="1.3" />
      <path d="M5.5 7V5.25a2.5 2.5 0 0 1 5 0V7" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  );
}

export function CheckIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M3.5 8.5l3 3 6-7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** A centered single-statement view: headline, one or two lines of support, then one object. */
export function Stage({ children, labelledBy }: { children: ReactNode; labelledBy?: string }) {
  return (
    <section aria-labelledby={labelledBy} className={styles.stage}>
      {children}
    </section>
  );
}
