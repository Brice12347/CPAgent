'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { alikeOf, boxName, decisionFor, formNotes, formTitle, isAsked, itemNote, nameProblem, problemText, shown } from '../lib/documents.ts';
import type { Answer, LookAlike, TaxForm } from '../lib/documents.ts';
import type { InterviewState } from '../lib/types.ts';
import styles from './documents.module.css';
import type { Decided } from './useDocuments.ts';
import { CheckIcon, ui } from './ui.tsx';

type Props = {
  form: TaxForm;
  /** Every form that has been opened, to describe a look-alike the answers do not show yet. */
  known: TaxForm[];
  taxYear: number;
  collected: NonNullable<InterviewState['collected']>;
  readOnly: boolean;
  /** Reads the answers again, when a look-alike cannot be described. */
  onRefresh: () => Promise<void>;
  onDecide: (decision: ReturnType<typeof decisionFor>) => Promise<Decided>;
};

/**
 * One form to compare with the paper: what each box was read as, what is unsure, and one decision
 * about the whole of it. Nothing counts until the client accepts, and it says so.
 */
export function FormCheck({ form, known, taxYear, collected, readOnly, onRefresh, onDecide }: Props) {
  const id = useId();
  const [drop, setDrop] = useState<ReadonlySet<string>>(new Set());
  const [answer, setAnswer] = useState<Answer | null>(null);
  /** For "separate": the client has said that these are two papers. */
  const [sure, setSure] = useState(false);
  /** What the service asked about last, when that is newer than the form on the page. */
  const [asked, setAsked] = useState<LookAlike[] | null>(null);
  const [busy, setBusy] = useState<'accept' | 'reject' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const likes = asked ?? (isAsked(form) ? form.resembles : []);
  const open = form.decision === null && !readOnly;
  const otherYear = form.flags.includes('wrong_tax_year');
  const alikes = likes.map((like) => alikeOf(like, collected, known));
  // Nobody can say whether two papers are the same without seeing what the other one is.
  const blind = alikes.some((a) => !a.known);
  const nameless = open && !otherYear ? nameProblem(form, [...drop], answer, likes, collected) : null;
  const answered = likes.length === 0 || (answer !== null && ('same' in answer || sure));
  const notes = formNotes(form, taxYear);
  const title = formTitle(form);

  // What the form resembles has changed: an answer about the old list no longer counts.
  const shownRefs = form.resembles.map((l) => l.ref).join();
  const refs = useRef(shownRefs);
  useEffect(() => {
    if (refs.current === shownRefs) return;
    refs.current = shownRefs;
    reset(null);
  }, [shownRefs]);

  function reset(question: LookAlike[] | null) {
    setAsked(question);
    setAnswer(null);
    setSure(false);
  }

  async function send(decision: ReturnType<typeof decisionFor>) {
    setBusy(decision.decision);
    setError(null);
    const res = await onDecide(decision);
    setBusy(null);
    if (res.ok) return;
    if (!res.question) {
      // The form on the page is up to date again, so what was asked before it is not.
      if (res.error === 'case_changed') reset(null);
      return setError(problemText(res.error));
    }
    // Something else looks like it by now, so an earlier answer no longer covers everything.
    reset(res.question);
    setError(likes.length > 0 ? 'Your answers have changed since this was opened. Please answer again.' : null);
  }

  const toggle = (item: string) =>
    setDrop((all) => {
      const next = new Set(all);
      if (!next.delete(item)) next.add(item);
      return next;
    });

  return (
    <section className={styles.form} aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>{title}</h3>
      {form.decision === 'accepted' ? (
        <p className={styles.done}>
          <CheckIcon /> In your answers
        </p>
      ) : form.decision === 'rejected' ? (
        <p className={styles.quietLine}>Not used</p>
      ) : readOnly ? (
        <p className={styles.formNote}>Not accepted here. Your CPA will look at it.</p>
      ) : null}
      {notes.map((n) => (
        <p key={n} className={styles.formNote}>
          {n}
        </p>
      ))}

      {open && !otherYear ? <p className={styles.formNote}>Compare each line with your paper.</p> : null}
      <ul className={styles.boxes}>
        {form.items.map((item) => {
          const out = drop.has(item.id);
          const note = itemNote(item, form, out, readOnly);
          return (
            <li key={item.id} data-look={note?.look ? '' : undefined} data-out={out || form.decision === 'rejected' ? '' : undefined}>
              <div className={styles.box}>
                <span className={styles.boxLabel}>{item.label}</span>
                <span className={styles.boxPlace}>{boxName(item.box)}</span>
              </div>
              <div className={styles.read}>
                {item.value === null ? <span className={styles.blankValue}>No value</span> : <span className={styles.value}>{shown(item.value)}</span>}
                {open && !otherYear && item.value !== null ? (
                  <button type="button" className={styles.link} aria-pressed={out} onClick={() => toggle(item.id)} disabled={busy !== null}>
                    {out ? 'Put it back' : 'This is wrong'}
                    <span className={ui.visuallyHidden}> {item.label}</span>
                  </button>
                ) : null}
              </div>
              {note ? <p className={styles.itemNote}>{note.text}</p> : null}
            </li>
          );
        })}
      </ul>

      {open && !otherYear && likes.length > 0 ? (
        <fieldset className={styles.question} disabled={busy !== null || blind}>
          <legend>Have you told us about this form already?</legend>
          <p>It looks like something you have already given us. The same paper must count only once.</p>
          {alikes.map((alike) => (
            <label key={alike.ref} className={styles.option}>
              <input type="radio" name={`${id}-answer`} checked={answer !== null && 'same' in answer && answer.same === alike.ref} onChange={() => setAnswer({ same: alike.ref })} />
              <span>
                <strong>It is the same form as this one</strong>
                <span className={styles.alike}>
                  {alike.title}
                  {alike.rows.map((r) => (
                    <span key={r.label}>
                      {r.label} {r.value}
                    </span>
                    ))}
                  </span>
                  {alike.sameFile ? <span className={styles.optionNote}>This copy will not be used.</span> : <span className={styles.optionNote}>The amounts you gave stay. If any differ, your CPA will see that.</span>}
                </span>
              </label>
          ))}
          <label className={styles.option}>
            <input type="radio" name={`${id}-answer`} checked={answer !== null && 'separate' in answer} onChange={() => setAnswer({ separate: true })} />
            <span>
              <strong>It is a separate form</strong>
              <span className={styles.optionNote}>For example, a second job or another account.</span>
            </span>
          </label>
          {answer !== null && 'separate' in answer ? (
            <label className={styles.sure}>
              <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />
              <span>I have two different papers. If they were the same one, this income would be counted twice.</span>
            </label>
          ) : null}
        </fieldset>
      ) : null}

      {open && !otherYear && blind ? (
        <div className={styles.trouble} role="alert">
          <p>We cannot show what this form looks like just now, so please do not answer yet.</p>
          <button type="button" className={ui.quiet} onClick={() => {
              reset(null);
              void onRefresh();
            }}>
            Try again
          </button>
        </div>
      ) : null}

      {nameless ? <p className={styles.nameless}>{nameless}</p> : null}

      {error && !readOnly ? (
        <p className={ui.error} role="alert">
          {error}
        </p>
      ) : null}

      {open ? (
        <div className={styles.decide}>
          {otherYear ? null : <p>Nothing on this form counts until you accept it.</p>}
          <div className={styles.buttons}>
            {otherYear ? null : (
              <button type="button" className={ui.primary} disabled={busy !== null || !answered || blind || nameless !== null} onClick={() => void send(decisionFor(form, [...drop], likes.length > 0 ? answer : null, likes))}>
                {busy === 'accept' ? 'Accepting' : 'Accept this form'}
              </button>
            )}
            <button type="button" className={ui.quiet} disabled={busy !== null} onClick={() => void send({ id: form.id, decision: 'reject', drop: [] })}>
              Do not use this form
            </button>
          </div>
          {!answered && !blind ? <p className={styles.quietLine}>Answer the question above first.</p> : null}
        </div>
      ) : null}
    </section>
  );
}
