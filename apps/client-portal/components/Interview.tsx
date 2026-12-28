'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import { post } from '../lib/client.ts';
import type { ApiResult } from '../lib/client.ts';
import type { IdentifierSavedResponse, InterviewState, PortalView, SavedIdentifier, SecureAction } from '../lib/types.ts';
import { Finished } from './Finished.tsx';
import styles from './interview.module.css';
import type { ShellProps } from './Portal.tsx';
import { SecureField, SavedField } from './SecureField.tsx';
import { Shell } from './Shell.tsx';
import { ArrowUp, Headline, Spark, ui } from './ui.tsx';

type InterviewView = Extract<PortalView, { step: 'interview' }>;

const NOTICES: Record<string, string> = {
  identifier_in_message:
    'Please keep SSNs, account numbers and full dates out of the chat. Use the secure field for those, and write other dates like "April 15".',
  turn_in_progress: 'Your last message is still being answered. Wait a moment, then send again.',
  consent_required: 'The interview cannot start until your consent is in place. Your CPA may still be setting up the consent form.',
  interview_closed: 'This interview is closed. Reload the page to see where your return stands.',
  unauthenticated: 'Your session has ended. Sign in again.',
  network: 'You appear to be offline. Check your connection, then try again.',
};

const SECURE_ERRORS: Record<string, string> = {
  ssn_must_be_9_digits: 'Enter all 9 digits.',
  ssn_invalid: 'That is not a valid Social Security number. Check it and try again.',
  itin_must_be_9_digits: 'Enter all 9 digits.',
  itin_invalid: 'That is not a valid ITIN. Check it and try again.',
  routing_must_be_9_digits: 'A routing number has 9 digits.',
  routing_checksum_failed: 'That routing number is not valid. Check it against a check or your bank.',
  bank_routing_invalid: 'A routing number has 9 digits.',
  account_must_be_4_to_17_digits: 'An account number has 4 to 17 digits.',
  bank_account_invalid: 'An account number has 4 to 17 digits.',
  date_must_be_yyyy_mm_dd: 'Enter the full date.',
  date_of_birth_invalid: 'Enter the full date.',
  date_invalid: 'That date does not exist. Check it and try again.',
  date_out_of_range: 'Enter a date between 1900 and today.',
  case_locked: 'Your return is with your CPA now, so this field is locked.',
  case_closed: 'This return is closed. Contact your CPA.',
  unauthenticated: 'Your session has ended. Sign in again.',
  network: 'You appear to be offline. Nothing was saved.',
};

/** The order secure fields appear in, so a saved field keeps its place. */
const FIELD_ORDER = ['ssn:taxpayer', 'date_of_birth:taxpayer', 'ssn:spouse', 'date_of_birth:spouse', 'bank_routing:refund', 'bank_account:refund'];
const fieldKey = (kind: string, subject: string) => `${kind === 'itin' ? 'ssn' : kind}:${subject}`;
const rank = (key: string) => {
  const i = FIELD_ORDER.indexOf(key);
  return i === -1 ? FIELD_ORDER.length : i;
};

export function Interview({ shell, view }: { shell: ShellProps; demo: boolean; view: InterviewView }) {
  const [state, setState] = useState<InterviewState>(view.interview);
  const [saved, setSaved] = useState<SavedIdentifier[]>(view.saved);
  const [pending, setPending] = useState(false);
  const [draft, setDraft] = useState('');
  const [outgoing, setOutgoing] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const started = useRef(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const finished = state.actions.some((a) => a.type === 'finished');
  const secure = state.actions.filter((a): a is SecureAction => a.type === 'secure_identifier');
  const fields = [
    ...saved.map((s) => ({ key: fieldKey(s.kind, s.subject), saved: s, action: null })),
    ...secure
      .filter((a) => !saved.some((s) => fieldKey(s.kind, s.subject) === fieldKey(a.kind, a.subject)))
      .map((a) => ({ key: fieldKey(a.kind, a.subject), saved: null, action: a })),
  ].sort((a, b) => rank(a.key) - rank(b.key));

  async function turn(call: () => Promise<ApiResult<InterviewState>>) {
    setPending(true);
    const res = await call();
    setPending(false);
    if (res.ok) setState(res.data);
    else setNotice(res.error === 'identifier_in_message' && res.message ? res.message : (NOTICES[res.error] ?? 'That did not go through. Try again in a minute.'));
    return res;
  }

  // Opens the interview the first time; the agent speaks first.
  useEffect(() => {
    if (started.current || finished || state.messages.length > 0) return;
    started.current = true;
    void turn(() => post<InterviewState>(`/api/cases/${view.caseId}/interview/start`, {}));
    // Runs once on mount.
  }, []);

  // Keep the newest message in view.
  const count = state.messages.length;
  useEffect(() => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // The page scrolls, not the log: going to the very bottom keeps the docked bar clear of the content.
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: reduce || count === view.interview.messages.length ? 'auto' : 'smooth' });
  }, [count, outgoing, pending, view.interview.messages.length]);

  // The composer grows with its text, up to a limit.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 168)}px`;
  }, [draft]);

  async function send(e?: FormEvent) {
    e?.preventDefault();
    const text = draft.trim();
    if (!text || pending) return;
    setNotice(null);
    setOutgoing(text);
    setDraft('');
    const res = await turn(() => post<InterviewState>(`/api/cases/${view.caseId}/interview/messages`, { text }));
    setOutgoing(null);
    // Give the text back so it can be edited and sent again, unless it holds an identifier: that is
    // dropped rather than left on screen.
    if (!res.ok && res.error !== 'identifier_in_message') setDraft(text);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  }

  async function saveIdentifier(action: SecureAction, value: string): Promise<string | null> {
    const digits = value.replace(/[\s-]/g, '');
    // One field takes an SSN or an ITIN; ITINs always begin with 9.
    const kind = action.kind === 'ssn' && /^9\d{8}$/.test(digits) ? 'itin' : action.kind;
    setNotice(null);
    setPending(true);
    const res = await post<IdentifierSavedResponse>(`/api/cases/${view.caseId}/identifiers`, { kind, subject: action.subject, value });
    setPending(false);
    if (!res.ok) return SECURE_ERRORS[res.error] ?? 'This was not saved. Try again in a minute.';

    const { identifier, state: next, interviewError } = res.data;
    const key = fieldKey(identifier.kind, identifier.subject);
    setSaved((prev) => [...prev.filter((s) => fieldKey(s.kind, s.subject) !== key), { ...identifier, label: action.label }]);
    if (next) {
      setState(next);
    } else {
      setState((s) => ({ ...s, actions: s.actions.filter((a) => a.type !== 'secure_identifier' || fieldKey(a.kind, a.subject) !== key) }));
      setNotice(NOTICES[interviewError ?? ''] ?? 'Saved. The interview could not continue just now: send a message to carry on.');
    }
    return null;
  }

  if (finished) return <Finished shell={shell} name={view.name} />;

  const left = state.progress.remaining + state.progress.identifiersRemaining;
  const progress = left === 0 ? 'Almost done' : `${left} ${left === 1 ? 'item' : 'items'} left`;

  return (
    <Shell {...shell} status={<span className={styles.progress}>{progress}</span>}>
      <div className={styles.column}>
        <div className={styles.intro}>
          <Headline lead="Tell" rest="us about your year" />
          <p className={ui.lede}>
            Your answers help your CPA prepare your {view.taxYear} return. Your progress is saved, so you can stop and come back at any time.
          </p>
        </div>

        <div className={styles.log} role="log" aria-live="polite" aria-relevant="additions" aria-label="Interview">
          {state.messages.map((m) =>
            m.role === 'agent' ? (
              <div key={m.id} className={styles.agent}>
                <span className={styles.mark} aria-hidden="true">
                  <Spark />
                </span>
                <p className={styles.agentText}>
                  <span className={ui.visuallyHidden}>CPAgent: </span>
                  {m.text}
                </p>
              </div>
            ) : (
              <div key={m.id} className={styles.client}>
                <p className={styles.bubble}>
                  <span className={ui.visuallyHidden}>You: </span>
                  {m.text}
                </p>
              </div>
            ),
          )}
          {outgoing ? (
            <div className={styles.client}>
              <p className={`${styles.bubble} ${styles.sending}`}>{outgoing}</p>
            </div>
          ) : null}
          {pending ? (
            <div className={styles.agent} role="status">
              <span className={`${styles.mark} ${styles.markActive}`} aria-hidden="true">
                <Spark />
              </span>
              <p className={styles.writing}>Writing</p>
            </div>
          ) : null}
        </div>

        {fields.length > 0 ? (
          <section className={styles.secure} aria-label="Secure fields">
            {fields.map((f) =>
              f.saved ? (
                <SavedField key={f.key} item={f.saved} />
              ) : f.action ? (
                <SecureField key={f.key} action={f.action} disabled={pending} onSave={saveIdentifier} />
              ) : null,
            )}
          </section>
        ) : null}

      </div>

      <div className={styles.dock}>
        <div className={styles.dockInner}>
          {notice ? (
            <p className={styles.notice} role="alert">
              {notice}
            </p>
          ) : null}
          <form className={styles.composer} onSubmit={send}>
            <label htmlFor="reply" className={ui.visuallyHidden}>
              Your reply
            </label>
            <textarea
              id="reply"
              ref={inputRef}
              className={styles.textarea}
              rows={1}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onKeyDown}
              placeholder="Type your answer"
              maxLength={4000}
              autoComplete="off"
            />
            <button type="submit" className={styles.send} disabled={!draft.trim() || pending} aria-label="Send">
              <ArrowUp />
            </button>
          </form>
        </div>
      </div>
    </Shell>
  );
}
