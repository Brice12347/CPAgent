'use client';

import { useEffect, useRef, useState } from 'react';
import type { SavedIdentifier, SecureAction } from '../lib/types.ts';
import styles from './secure.module.css';
import { SecureField } from './SecureField.tsx';
import { CheckIcon, LockIcon, ui } from './ui.tsx';

type Props = {
  needed: SecureAction[];
  saved: SavedIdentifier[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  disabled: boolean;
  onSave: (action: SecureAction, value: string) => Promise<string | null>;
  /** Called after the last one is saved, to hand the keyboard back to the chat. */
  onAllSaved: () => void;
};

const keyOf = (a: { kind: string; subject: string }) => `${a.kind}:${a.subject}`;
const count = (n: number) => `${n} private ${n === 1 ? 'detail' : 'details'} to fill in`;

/**
 * The private details, kept at the top of the interview and in view while the conversation scrolls.
 * One field is open at a time so the tray stays short; the rest are one tap away. It can be folded
 * to a single line, and it opens by itself when a new field is needed.
 */
export function SecureTray({ needed, saved, open, onOpenChange, disabled, onSave, onAllSaved }: Props) {
  const [chosen, setChosen] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [fresh, setFresh] = useState(false);
  const known = useRef(new Set(needed.map(keyOf)));
  const body = useRef<HTMLDivElement>(null);

  const current = needed.find((a) => keyOf(a) === chosen) ?? needed[0];
  const others = needed.filter((a) => a !== current);

  // A field that was not needed before: open the tray and say so, wherever the page is scrolled.
  const keys = needed.map(keyOf).join(' ');
  useEffect(() => {
    const added = needed.filter((a) => !known.current.has(keyOf(a)));
    for (const a of added) known.current.add(keyOf(a));
    if (added.length === 0) return;
    onOpenChange(true);
    setFresh(true);
    setAnnouncement(`New private detail needed at the top of the page: ${added.map((a) => a.label).join(', ')}.`);
    const timer = setTimeout(() => setFresh(false), 1600);
    return () => clearTimeout(timer);
    // Only the set of fields matters, not the array's identity.
  }, [keys]);

  async function save(action: SecureAction, value: string) {
    const error = await onSave(action, value);
    if (!error) {
      setChosen(null);
      if (others.length === 0) onAllSaved();
      // The saved field is gone from the page: move on to the next one.
      else requestAnimationFrame(() => body.current?.querySelector('input')?.focus());
    }
    return error;
  }

  if (needed.length === 0 && saved.length === 0) return null;

  return (
    <section className={styles.tray} data-waiting={needed.length > 0 ? true : undefined} data-fresh={fresh ? true : undefined} aria-label="Private details">
      <p className={ui.visuallyHidden} role="status">
        {announcement}
      </p>
      {current ? (
        <>
          <div className={styles.head}>
            <LockIcon />
            <p className={styles.count}>{count(needed.length)}</p>
            <button type="button" className={styles.toggle} aria-expanded={open} aria-controls="private-details" onClick={() => onOpenChange(!open)}>
              {open ? 'Hide' : 'Fill in'}
            </button>
          </div>
          {/* Kept on the page while folded, so a half-typed value is not lost. */}
          <div id="private-details" ref={body} hidden={!open}>
            <SecureField key={keyOf(current)} action={current} disabled={disabled} onSave={save} />
            {others.length > 0 ? (
              <p className={styles.others}>
                Also needed:{' '}
                {others.map((a) => (
                  <button key={keyOf(a)} type="button" onClick={() => setChosen(keyOf(a))}>
                    {a.label}
                  </button>
                ))}
              </p>
            ) : null}
          </div>
        </>
      ) : null}
      {saved.length > 0 && (open || !current) ? (
        <ul className={styles.saved}>
          {saved.map((s) => (
            <li key={keyOf(s)}>
              <CheckIcon />
              <span>{s.label} saved</span>
              <span className={styles.masked}>{s.masked}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
