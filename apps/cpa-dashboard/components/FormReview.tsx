'use client';

import { alikeOf, boxName, decisionFor, formTitle, isAsked, questionIn, shown } from '@cpagent/web-kit/forms.ts';
import type { Answer, LookAlike } from '@cpagent/web-kit/forms.ts';
import { useEffect, useId, useRef, useState } from 'react';
import type { Collected, TaxForm } from '../lib/types.ts';
import { boxState, formNotes } from '../lib/wording.ts';
import styles from './evidence.module.css';
import { Problem, focusOn, ui, useOpener } from './ui.tsx';
import { useSend } from './useSend.ts';

type Props = { documentId: string; /** The file is already named after this form, its only one. */ titled: boolean; form: TaxForm; /** Every form that was loaded, to describe a look-alike. */ known: TaxForm[]; collected: Collected[]; taxYear: number; /** Whether it can be decided now. */ open: boolean; marked: string | null };

/**
 * One form of a file: every box with what became of it, and the decision when the client has not
 * made it. A form counts as a whole, and one that looks like something in the return needs an
 * answer first, because a wrong one counts income twice.
 */
export function FormReview({ titled, documentId, form, known, collected, taxYear, open, marked }: Props) {
  const id = useId();
  const { send, busy, error, setError } = useSend();
  const [drop, setDrop] = useState<ReadonlySet<string>>(new Set());
  const [answer, setAnswer] = useState<Answer | null>(null);
  /** For "separate": the CPA has said that these are two papers. */
  const [sure, setSure] = useState(false);
  /** What the service asked about last, when that is newer than the form on the page. */
  const [asked, setAsked] = useState<LookAlike[] | null>(null);

  /** A form that was turned down is being looked at again. */
  const [again, setAgain] = useState(false);
  const turnedDown = open && form.decision === 'rejected';
  const againButton = useOpener(turnedDown && again);

  const undecided = open && (form.decision === null || (turnedDown && again));
  const otherYear = form.flags.includes('wrong_tax_year');
  const likes = asked ?? (isAsked({ ...form, decision: null }) ? form.resembles : []);
  const alikes = likes.map((l) => alikeOf(l, collected, known));
  // Nobody can say whether two papers are the same without seeing what the other one is.
  const blind = alikes.some((a) => !a.known);
  const answered = likes.length === 0 || (answer !== null && ('same' in answer || sure));

  function reset(question: LookAlike[] | null) {
    setAsked(question);
    setAnswer(null);
    setSure(false);
  }
  // What the form resembles has changed: an answer about the old list no longer counts.
  const refs = form.resembles.map((l) => l.ref).join();
  const before = useRef(refs);
  useEffect(() => {
    if (before.current === refs) return;
    before.current = refs;
    reset(null);
  }, [refs]);

  async function decide(decision: ReturnType<typeof decisionFor>) {
    const res = await send(`/api/documents/${documentId}/review`, { forms: [decision] });
    if (res.ok) {
      setAgain(false);
      return focusOn(`form-${form.id}`);
    }
    const question = questionIn(res.error, res.body);
    if (question) {
      setError(likes.length > 0 ? 'The answers have changed since this was opened. Please say again which it is.' : null);
      return reset(question);
    }
    if (res.error === 'case_changed') reset(null);
  }
  const toggle = (item: string) =>
    setDrop((all) => {
      const next = new Set(all);
      if (!next.delete(item)) next.add(item);
      return next;
    });

  return (
    <section className={styles.form} id={`form-${form.id}`} tabIndex={-1} aria-labelledby={`${id}-title`} data-marked={marked === `form-${form.id}` ? '' : undefined}>
      <h4 id={`${id}-title`} className={titled ? ui.visuallyHidden : undefined}>{formTitle(form)}</h4>
      <p className={ui.muted}>{form.decision === 'accepted' ? 'Accepted' : form.decision === 'rejected' ? 'Turned down, so its values are not in the answers' : 'Nobody has accepted it, so its values do not count'}</p>
      {formNotes(form, taxYear).map((n) => (
        <p key={n}>{n}</p>
      ))}
      <ul className={styles.boxes}>
        {form.items.map((i) => {
          const out = drop.has(i.id);
          const state = boxState(i, form, out);
          return (
            <li key={i.id} id={`item-${i.id}`} tabIndex={-1} data-look={state.look ? '' : undefined} data-out={out || (i.status === 'rejected' && !undecided) ? '' : undefined} data-marked={marked === `item-${i.id}` ? '' : undefined}>
              <span>
                {i.label} <span className={ui.muted}>{boxName(i.box)}</span>
              </span>
              <span className={styles.read}>{i.value === null ? 'No value' : shown(i.value)}</span>
              <span className={styles.state}>
                {state.text}
                {undecided && !otherYear && i.value !== null ? (
                  <button type="button" className={ui.quiet} aria-pressed={out} disabled={busy} onClick={() => toggle(i.id)}>
                    {out ? 'Put it back' : 'Leave it out'}
                    <span className={ui.visuallyHidden}> {i.label}</span>
                  </button>
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>

      {undecided && !otherYear && likes.length > 0 ? (
        <fieldset className={styles.question} disabled={busy || blind}>
          <legend>Is this form in the return already?</legend>
          <p>The same paper must count only once.</p>
          {alikes.map((a) => (
            <label key={a.ref} className={ui.option}>
              <input type="radio" name={`${id}-answer`} checked={answer !== null && 'same' in answer && answer.same === a.ref} onChange={() => setAnswer({ same: a.ref })} />
              <span>
                <strong>It is the same as {a.title}</strong>
                {a.rows.length > 0 ? <span>{a.rows.map((r) => `${r.label} ${r.value}`).join(', ')}</span> : null}
                <span>{a.sameFile ? 'This copy will not be used.' : 'The answers on file stay. What differs is shown to you.'}</span>
              </span>
            </label>
          ))}
          <label className={ui.option}>
            <input type="radio" name={`${id}-answer`} checked={answer !== null && 'separate' in answer} onChange={() => setAnswer({ separate: true })} />
            <span>
              <strong>It is a separate form</strong>
              <span>For example, a second job or another account.</span>
            </span>
          </label>
          {answer !== null && 'separate' in answer ? (
            <label className={ui.option}>
              <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />
              <span>
                <strong>These are two different papers</strong>
                <span>If they were the same one, this income would be counted twice.</span>
              </span>
            </label>
          ) : null}
        </fieldset>
      ) : null}
      {undecided && blind ? (
        <p className={ui.notLoaded} role="alert">
          CPAgent cannot show what this form looks like just now, so it cannot be decided. Reload the page to try again.
        </p>
      ) : null}
      <Problem>{error}</Problem>
      {undecided ? (
        <div className={ui.buttons}>
          {otherYear ? null : (
            <button type="button" className={ui.primary} disabled={busy || !answered || blind} onClick={() => void decide(decisionFor(form, [...drop], likes.length > 0 ? answer : null, likes))}>
              {busy ? 'One moment' : 'Accept this form'}
            </button>
          )}
          {turnedDown ? (
            <button
              type="button"
              className={ui.quiet}
              disabled={busy}
              onClick={() => {
                setAgain(false);
                setDrop(new Set());
                setError(null);
                reset(null);
              }}
            >
              Cancel
            </button>
          ) : (
            <button type="button" className={ui.quiet} disabled={busy} onClick={() => void decide({ id: form.id, decision: 'reject', drop: [] })}>
              Do not use it
            </button>
          )}
          {!answered && !blind ? <span className={ui.muted}>Answer the question first.</span> : null}
        </div>
      ) : turnedDown && !otherYear ? (
        <div key="again">
          <button
            ref={againButton}
            type="button"
            className={ui.quiet}
            onClick={() => {
              setAgain(true);
              // Not on the button that takes its place, which would accept the form at a second press.
              focusOn(`form-${form.id}`);
            }}
          >
            Use this form after all
          </button>
        </div>
      ) : null}
    </section>
  );
}
