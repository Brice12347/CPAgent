'use client';

import { useEffect, useState } from 'react';
import { nextPhrase, phrasesFor } from '../lib/activity.ts';
import type { RecordRow } from '../lib/record.ts';
import { AgentMark } from './AgentMark.tsx';
import styles from './interview.module.css';
import { ui } from './ui.tsx';

/** After this long, say that the answer is safe and the wait is normal. */
const LONG_WAIT_MS = 12_000;

/**
 * Shown while CPAgent works on its reply: a changing phrase, a pen line, and on small screens the
 * answers just recorded, because the sheet beside the chat has no room there. Screen readers hear
 * one steady message.
 */
export function Activity({ answered, saved, noted }: { answered: boolean; saved: boolean; noted: RecordRow[] }) {
  const [phrase, setPhrase] = useState({ now: 'writing', before: '' });
  const [long, setLong] = useState(false);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const turn = () => {
      // An uneven rhythm reads as someone at work rather than a clock.
      timer = setTimeout(() => {
        if (!document.hidden) setPhrase(({ now }) => ({ now: nextPhrase(phrasesFor(answered), now), before: now }));
        turn();
      }, 3400 + Math.random() * 2200);
    };
    turn();
    const wait = setTimeout(() => setLong(true), LONG_WAIT_MS);
    return () => {
      clearTimeout(timer);
      clearTimeout(wait);
    };
  }, [answered]);

  return (
    <div className={styles.agent}>
      <AgentMark />
      <div className={styles.activity}>
        <p role="status" className={ui.visuallyHidden}>
          CPAgent is writing
        </p>
        <div aria-hidden="true">
          <p className={styles.phrase}>
            CPAgent is{' '}
            <span className={styles.swap}>
              {phrase.before ? (
                <span key={`${phrase.before}-out`} className={styles.out}>
                  {phrase.before}
                </span>
              ) : null}
              <span key={phrase.now} className={phrase.before ? styles.in : undefined}>
                {phrase.now}
              </span>
            </span>
          </p>
          <svg className={styles.pen} viewBox="0 0 132 18" fill="none">
            <path
              pathLength="100"
              d="M2 11c4-8 8-9 8-3s-5 8-3 8 7-11 11-11-3 11 1 11 7-10 11-10-2 10 2 10 6-7 9-7 0 7 4 7 9-13 12-13-7 13-3 13 8-8 12-8-3 8 1 8 7-9 11-9-2 9 2 9 7-6 11-6 8 4 16 1 14-3 25-2"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </div>
        {noted.length > 0 ? (
          <ul className={styles.noted} aria-hidden="true">
            {noted.map((row) => (
              <li key={row.id}>
                <span>{row.label}</span> {row.value}
              </li>
            ))}
          </ul>
        ) : null}
        {long ? <p className={styles.long}>{saved ? 'Your answer is saved. A reply can take up to a minute.' : 'A reply can take up to a minute.'}</p> : null}
      </div>
    </div>
  );
}
