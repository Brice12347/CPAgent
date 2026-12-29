'use client';

import { useEffect, useRef } from 'react';
import type { RecordGroup, RecordRow } from '../lib/record.ts';
import styles from './sheet.module.css';
import { LockIcon } from './ui.tsx';

type Props = {
  taxYear: number;
  groups: RecordGroup[];
  saved: RecordRow[];
  /** Answers still to come, private details included. */
  left: number;
  /** True while CPAgent works: the next line on the sheet is drawn. */
  working: boolean;
  titleId: string;
};

/** Blank lines shown for what is still to come. */
const MAX_BLANK = 3;

/**
 * The client's own answers, written down as they are recorded. It is a record for their CPA and
 * says so: it is not a tax form, and it shows nothing worked out from the answers.
 */
export function AnswerSheet({ taxYear, groups, saved, left, working, titleId }: Props) {
  const paper = useRef<HTMLDivElement>(null);
  const rows = [...groups.flatMap((g) => g.rows), ...saved];

  // Rows there from the start are simply there. Later ones settle in, a moment apart when several
  // arrive together. The place in its batch is fixed when a row is first seen.
  const seen = useRef<Map<string, number> | null>(null);
  const first = seen.current === null;
  const places = (seen.current ??= new Map());
  let batch = 0;
  for (const row of rows) if (!places.has(row.id)) places.set(row.id, first ? -1 : Math.min(batch++, 6));

  // Bring a new row into view inside the sheet. The page itself does not move.
  const count = rows.length;
  const ids = rows.map((r) => r.id).join('|');
  const before = useRef(ids);
  useEffect(() => {
    const known = new Set(before.current.split('|'));
    before.current = ids;
    const box = paper.current;
    const added = box && [...box.querySelectorAll<HTMLElement>('[data-row]')].find((el) => !known.has(el.dataset['row']!));
    if (!box || !added) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    box.scrollTo({ top: added.offsetTop - box.clientHeight / 2, behavior: reduce ? 'auto' : 'smooth' });
  }, [ids]);

  const line = (row: RecordRow) => {
    const place = places.get(row.id) ?? -1;
    return (
      <div key={row.id} data-row={row.id} data-new={place >= 0 ? '' : undefined} style={place > 0 ? { animationDelay: `${place * 140}ms` } : undefined}>
        <dt>{row.label}</dt>
        <dd>{row.value}</dd>
      </div>
    );
  };

  return (
    <div ref={paper} className={styles.paper} tabIndex={0} role="region" aria-labelledby={titleId}>
      <div className={styles.head}>
        <h2 id={titleId}>Your answers</h2>
        <p>What you have told us for {taxYear}, written down for your CPA. This is not a tax form.</p>
      </div>
      {count === 0 ? <p className={styles.empty}>Each answer is written here as you give it.</p> : null}
      {groups.map((g) => (
        <section key={g.id} className={styles.group}>
          <h3>{g.name}</h3>
          <dl>{g.rows.map(line)}</dl>
        </section>
      ))}
      {saved.length > 0 ? (
        <section className={styles.group}>
          <h3>
            <LockIcon /> Private details
          </h3>
          <dl>{saved.map(line)}</dl>
        </section>
      ) : null}
      {left > 0 ? (
        <div className={styles.rest} data-working={working ? '' : undefined}>
          {Array.from({ length: Math.min(left, MAX_BLANK) }, (_, i) => (
            <span key={i} className={styles.blank} aria-hidden="true" />
          ))}
          <p>
            {left} {left === 1 ? 'answer' : 'answers'} still to come
          </p>
        </div>
      ) : null}
    </div>
  );
}
