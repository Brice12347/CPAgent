'use client';

import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { movesFrom } from '../lib/moves.ts';
import type { Move } from '../lib/moves.ts';
import type { Case } from '../lib/types.ts';
import styles from './case.module.css';
import { Problem, focusOn, ui } from './ui.tsx';
import { useSend } from './useSend.ts';

/** The head of a return, with the steps that are possible now. Each says what it means before it is taken. */
export function Moves({ kase, clientName, children }: { kase: Case; clientName: string; children: ReactNode }) {
  const { send, busy, error, setError } = useSend();
  const [question, setQuestion] = useState<{ move: Move; from: Case['status'] } | null>(null);
  // A question about a step from where the return no longer stands is not asked any more.
  const asking = question && question.from === kase.status ? question.move : null;
  const opener = useRef<HTMLButtonElement | null>(null);
  const moves = movesFrom(kase.status);

  async function take(move: Move) {
    const res = await send(`/api/cases/${kase.id}/status`, { status: move.to, from: kase.status });
    if (!res.ok && res.error !== 'status_changed' && res.error !== 'invalid_transition') return;
    setQuestion(null);
    focusOn('case-title');
  }
  return (
    <header className={styles.head}>
      <div className={styles.headRow}>
        <div className={styles.who}>{children}</div>
        {moves.length > 0 ? (
          <div className={ui.buttons}>
            {moves.map((m, i) => (
              <button
                key={m.to}
                type="button"
                className={i === 0 && !m.final && kase.status === 'submitted' ? ui.primary : m.final ? ui.quiet : ui.secondary}
                aria-expanded={asking?.to === m.to}
                disabled={busy}
                onClick={(e) => {
                  opener.current = e.currentTarget;
                  setError(null);
                  setQuestion(asking?.to === m.to ? null : { move: m, from: kase.status });
                }}
              >
                {m.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {asking ? (
        <div className={styles.asking} role="group" aria-label={asking.label}>
          <p>{asking.means}</p>
          <Problem>{error}</Problem>
          <div className={ui.buttons}>
            <button type="button" autoFocus className={asking.final ? ui.danger : ui.primary} disabled={busy} onClick={() => void take(asking)}>
              {busy ? 'One moment' : asking.confirm}
              <span className={ui.visuallyHidden}>, the return of {clientName}</span>
            </button>
            <button
              type="button"
              className={ui.quiet}
              disabled={busy}
              onClick={() => {
                setQuestion(null);
                opener.current?.focus();
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}
      {!asking && error ? <Problem>{error}</Problem> : null}
    </header>
  );
}
