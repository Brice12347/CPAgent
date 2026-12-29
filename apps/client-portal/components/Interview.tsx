'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import { get, isSaved, mayStillBeRunning, outcomeOf, post, waitForReply, withEarlyReads } from '../lib/client.ts';
import type { ApiResult } from '../lib/client.ts';
import { fieldKey, groupAnswers, mergeSaved, rank, savedRows } from '../lib/record.ts';
import type { IdentifierSavedResponse, InterviewState, PortalView, SavedIdentifier, SecureAction } from '../lib/types.ts';
import { Activity } from './Activity.tsx';
import { AgentMark } from './AgentMark.tsx';
import { AnswerSheet } from './AnswerSheet.tsx';
import { Finished } from './Finished.tsx';
import styles from './interview.module.css';
import type { ShellProps } from './Portal.tsx';
import { SecureTray } from './SecureTray.tsx';
import sheet from './sheet.module.css';
import { Shell } from './Shell.tsx';
import { ArrowUp, Headline, ui } from './ui.tsx';

type InterviewView = Extract<PortalView, { step: 'interview' }>;

const NOTICES: Record<string, string> = {
  identifier_in_message: 'Please keep SSNs, account numbers and full dates out of the chat. Use the private details at the top of the page for those, and write other dates like "April 15".',
  turn_in_progress: 'Your last message is still being answered. Wait a moment, then send again.',
  consent_required: 'The interview cannot start until your consent is in place. Your CPA may still be setting up the consent form.',
  interview_closed: 'This interview is closed. Reload the page to see where your return stands.',
  unauthenticated: 'Your session has ended. Sign in again.',
  network: 'You appear to be offline. Check your connection, then try again.',
};

const FAILED = 'That did not go through. Try again in a minute.';
const UNKNOWN = 'We could not check whether your last message was saved. Check your connection and reload the page before you send it again.';
const STILL_WRITING = 'This reply is taking longer than usual. Your answer is saved: you can come back later and carry on from here.';
const NO_REPLY = 'Your answer is saved, but CPAgent could not reply just now. In a minute, send any short message to carry on.';
const REPLIED_TO_EARLIER = 'CPAgent has just replied to your earlier answer. Your last message was not sent: check it, then send it again.';
const SAVED_ONLY = 'Saved. The interview could not continue just now: send a message to carry on.';

/** Keeps the form's name in one piece: a plain hyphen lets "W-2" break across two lines. */
const wholeW2 = (text: string) => text.replace(/\bW-2/g, 'W\u20112');

const SECURE_ERRORS: Record<string, string> = {
  ssn_must_be_9_digits: 'Enter all 9 digits.',
  ssn_invalid: 'That is not a valid Social Security number. Check it and try again.',
  itin_must_be_9_digits: 'Enter all 9 digits.',
  itin_invalid: 'That is not a valid ITIN. Check it and try again.',
  routing_must_be_9_digits: 'A routing number has 9 digits.',
  routing_checksum_failed: "No U.S. bank has that routing number, so nothing was saved. Yours is the first nine digits at the bottom left of a paper check, or in your bank's app.",
  bank_routing_invalid: 'A routing number has 9 digits.',
  account_type_must_be_checking_or_savings: 'Choose checking or savings.',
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

/** Beside the chat from this width up (see interview.module.css). Below it, the sheet opens in a panel. */
const WIDE = '(min-width: 1000px)';

export function Interview({ shell, view }: { shell: ShellProps; demo: boolean; view: InterviewView }) {
  const [state, setState] = useState<InterviewState>(view.interview);
  const [saved, setSaved] = useState<SavedIdentifier[]>(view.saved);
  const [pending, setPending] = useState(false);
  const [draft, setDraft] = useState('');
  const [outgoing, setOutgoing] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [trayOpen, setTrayOpen] = useState(true);
  const [panelOpen, setPanelOpen] = useState(false);
  /** The turn that is running: whether the client typed something, and whether it is saved yet. */
  const [running, setRunning] = useState({ answered: false, saved: false });
  /** The rows that were on the sheet when the turn began. */
  const [rowsBefore, setRowsBefore] = useState<ReadonlySet<string>>(new Set());
  const started = useRef(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  /** The newest state, for steps that run long after the render they started in. */
  const latest = useRef(state);
  /** False once the page is left, so nothing goes on reading in the background. */
  const here = useRef(true);
  const panel = useRef<HTMLDialogElement>(null);

  const finished = state.actions.some((a) => a.type === 'finished');
  const secure = state.actions.filter((a): a is SecureAction => a.type === 'secure_identifier');
  const needed = secure.filter((a) => !saved.some((s) => fieldKey(s.kind, s.subject) === fieldKey(a.kind, a.subject))).sort((a, b) => rank(fieldKey(a.kind, a.subject)) - rank(fieldKey(b.kind, b.subject)));

  const groups = groupAnswers(state.collected ?? []);
  const details = savedRows(mergeSaved(state.savedDetails ?? [], saved));
  const rows = [...groups.flatMap((g) => g.rows), ...details];

  function show(next: InterviewState) {
    // An answer without the record leaves the sheet as it is.
    const kept = { ...next, collected: next.collected ?? latest.current.collected, savedDetails: next.savedDetails ?? latest.current.savedDetails };
    latest.current = kept;
    setState(kept);
  }

  const read = (): Promise<ApiResult<InterviewState>> => (here.current ? get<InterviewState>(`/api/cases/${view.caseId}/interview`) : Promise.resolve({ ok: false, status: 0, error: 'left' }));

  function begin(answered: boolean) {
    setRunning({ answered, saved: false });
    setRowsBefore(new Set(rows.map((r) => r.id)));
    setPending(true);
  }

  /**
   * Runs one turn and shows the reply. If the answer does not come back in time, the turn usually
   * carries on in the service, so this waits for the reply there instead of reporting a failure.
   * Returns whether the message (`text`, if the turn has one) is saved. `before` is how many messages
   * there were when the turn began.
   */
  async function turn(call: () => Promise<ApiResult<InterviewState>>, text: string | null = null, before = latest.current.messages.length): Promise<{ saved: boolean; error?: string }> {
    begin(text !== null);
    const onState = (s: InterviewState) => {
      show(s);
      // The saved message is in the conversation now, so its placeholder goes.
      if (text === null || !isSaved(before, s, text)) return;
      setOutgoing(null);
      setRunning({ answered: true, saved: true });
    };
    const res = await withEarlyReads(call, read, onState);
    if (res.ok) {
      show(res.data);
      setPending(false);
      return { saved: true };
    }
    const now = mayStillBeRunning(res.error) ? await waitForReply(read, onState) : null;
    setPending(false);
    if (!now) {
      setNotice(
        res.error === 'identifier_in_message' && res.message
          ? res.message
          : !mayStillBeRunning(res.error)
            ? (NOTICES[res.error] ?? FAILED)
            : text !== null
              ? UNKNOWN
              : latest.current.messages.length > 0
                ? SAVED_ONLY
                : (NOTICES[res.error] ?? FAILED),
      );
      return { saved: false, error: res.error };
    }
    const outcome = outcomeOf(before, now, text);
    if (outcome === 'not_saved') setNotice(now.replying ? NOTICES['turn_in_progress']! : now.messages.length > before ? REPLIED_TO_EARLIER : FAILED);
    else if (outcome === 'still_writing') setNotice(STILL_WRITING);
    else if (outcome === 'no_reply') setNotice(text !== null || now.messages.at(-1)?.role === 'client' ? NO_REPLY : now.messages.length === 0 ? FAILED : SAVED_ONLY);
    return { saved: outcome !== 'not_saved', error: res.error };
  }

  /** Waits for a turn that is already running. */
  const waitForTurn = (error = 'turn_in_progress', before?: number) => turn(async () => ({ ok: false, status: 0, error }), null, before);

  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  // The panel belongs to small screens: close it if the window grows and the sheet is beside the chat.
  useEffect(() => {
    const wide = window.matchMedia(WIDE);
    const close = () => wide.matches && panel.current?.close();
    wide.addEventListener('change', close);
    return () => wide.removeEventListener('change', close);
  }, []);

  // Opens the interview the first time; the agent speaks first.
  useEffect(() => {
    if (started.current || finished) return;
    if (state.messages.length > 0) {
      // Reloaded while the agent was still writing: pick up the wait.
      if (state.replying) {
        started.current = true;
        void waitForTurn().then(() => {
          // The reply may have been on the page already, with only the end of its turn to wait for.
          if (!latest.current.replying && latest.current.messages.at(-1)?.role === 'agent') setNotice(null);
        });
      }
      return;
    }
    started.current = true;
    void turn(() => post<InterviewState>(`/api/cases/${view.caseId}/interview/start`, {}));
    // Runs once on mount.
  }, []);

  // Keep the newest message in view.
  const count = state.messages.length;
  const newestAt = useRef(0);
  useEffect(() => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    newestAt.current = Date.now();
    // The page scrolls, not the log: going to the very bottom keeps the docked bar clear of the content.
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: reduce || count === view.interview.messages.length ? 'auto' : 'smooth' });
  }, [count, outgoing, pending, view.interview.messages.length]);

  // The private details take their own space at the top, so the page grows when they open. Someone
  // reading the newest message stays there; someone who scrolled up is left where they are.
  useEffect(() => {
    const page = document.documentElement;
    const fromBottom = page.scrollHeight - window.innerHeight - window.scrollY;
    if (fromBottom < 400 || Date.now() - newestAt.current < 1000) window.scrollTo({ top: page.scrollHeight });
  }, [trayOpen, needed.length]);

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
    const res = await turn(() => post<InterviewState>(`/api/cases/${view.caseId}/interview/messages`, { text }), text);
    setOutgoing(null);
    // Not saved: give the text back so it can be edited and sent again, unless it holds an identifier: that is
    // dropped rather than left on screen.
    // Anything typed during a long wait is kept after it.
    if (!res.saved && res.error !== 'identifier_in_message') setDraft((typed) => (typed.trim() ? `${text}\n${typed}` : text));
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  }

  async function saveIdentifier(action: SecureAction, value: string): Promise<string | null> {
    const digits = value.replace(/[\s\p{Pd}\p{Cf}\u2212]/gu, '');
    // One field takes an SSN or an ITIN; ITINs always begin with 9.
    const kind = action.kind === 'ssn' && /^9\d{8}$/.test(digits) ? 'itin' : action.kind;
    setNotice(null);
    // Counted before any early read can show the reply.
    const before = latest.current.messages.length;
    begin(false);
    const res = await withEarlyReads(() => post<IdentifierSavedResponse>(`/api/cases/${view.caseId}/identifiers`, { kind, subject: action.subject, value }), read, show);
    setPending(false);
    const key = fieldKey(kind, action.subject);
    if (!res.ok) {
      if (!mayStillBeRunning(res.error)) return SECURE_ERRORS[res.error] ?? 'This was not saved. Try again in a minute.';
      // The answer was lost, not necessarily the value. The interview knows which details are still needed.
      const check = await read();
      if (!check.ok) return 'We could not confirm that this was saved. Reload the page to check before you enter it again.';
      show(check.data);
      if (check.data.actions.some((a) => a.type === 'secure_identifier' && fieldKey(a.kind, a.subject) === key)) return 'This was not saved. Try again in a minute.';
      if (check.data.replying) void waitForTurn(res.error, before);
      else if (outcomeOf(before, check.data, null) !== 'replied') setNotice(SAVED_ONLY);
      return null;
    }

    const { identifier, state: next, interviewError } = res.data;
    setSaved((prev) => [...prev.filter((s) => fieldKey(s.kind, s.subject) !== key), { ...identifier, label: action.label }]);
    if (next) {
      show(next);
      return null;
    }
    const s = latest.current;
    show({ ...s, actions: s.actions.filter((a) => a.type !== 'secure_identifier' || fieldKey(a.kind, a.subject) !== key) });
    if (interviewError && mayStillBeRunning(interviewError)) void continueAfterSave(interviewError, identifier.kind, identifier.subject, before);
    else setNotice(NOTICES[interviewError ?? ''] ?? SAVED_ONLY);
    return null;
  }

  /** The value is in the vault but the agent's turn is late. Only the wait goes on: the value is not sent again. */
  async function continueAfterSave(error: string, kind: string, subject: string, before: number) {
    await waitForTurn(error, before);
    // Refused because another turn was running: the interview has not heard of the save yet.
    if (error !== 'turn_in_progress' || latest.current.replying) return;
    setNotice(null);
    await turn(() => post<InterviewState>(`/api/cases/${view.caseId}/interview/identifier-saved`, { kind, subject }));
  }

  if (finished) return <Finished shell={shell} name={view.name} />;

  const left = state.progress.remaining + state.progress.identifiersRemaining;
  const progress = left === 0 ? 'Almost done' : `${left} ${left === 1 ? 'answer' : 'answers'} to go`;

  // The browser makes the panel modal, traps focus in it and gives focus back when it closes.
  function openPanel() {
    setPanelOpen(true);
    panel.current?.showModal();
  }

  const answers = { taxYear: view.taxYear, groups, saved: details, left, working: pending };
  const status = (
    <>
      <span className={`${styles.progress} ${styles.onlyWide}`}>{progress}</span>
      <button type="button" className={`${ui.quiet} ${styles.progress} ${styles.onlySmall}`} aria-haspopup="dialog" onClick={openPanel}>
        {progress}
        <span className={ui.visuallyHidden}>: see your answers so far</span>
      </button>
    </>
  );

  return (
    <Shell {...shell} status={status}>
      <div className={styles.desk}>
        <div className={styles.chat}>
          <SecureTray needed={needed} saved={saved} open={trayOpen} onOpenChange={setTrayOpen} disabled={pending} onSave={saveIdentifier} onAllSaved={() => inputRef.current?.focus()} />

          <div className={styles.column}>
            <div className={styles.intro}>
              <Headline>Your {view.taxYear} tax interview</Headline>
              <p>Answer in your own words. Your progress is saved, so you can stop and come back at any time.</p>
            </div>

            <div className={styles.log} role="log" aria-live="polite" aria-relevant="additions" aria-label="Interview">
              {state.messages.map((m) =>
                m.role === 'agent' ? (
                  <div key={m.id} className={styles.agent}>
                    <AgentMark />
                    <p className={styles.agentText}>
                      <span className={ui.visuallyHidden}>CPAgent: </span>
                      {wholeW2(m.text)}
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
              {pending ? <Activity answered={running.answered} saved={running.saved} noted={rows.filter((r) => !rowsBefore.has(r.id)).slice(-4)} /> : null}
            </div>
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
                  onFocus={() => {
                    // On a phone the keyboard takes half the screen: fold the private details to one line.
                    if (window.matchMedia('(max-width: 640px)').matches) setTrayOpen(false);
                  }}
                  placeholder="Type your answer"
                  maxLength={4000}
                  autoComplete="off"
                  // Asks Grammarly to stay off: it sends what people type to its own servers.
                  data-gramm="false"
                  data-gramm_editor="false"
                  data-enable-grammarly="false"
                />
                <button type="submit" className={styles.send} disabled={!draft.trim() || pending} aria-label="Send">
                  <ArrowUp />
                </button>
              </form>
            </div>
          </div>
        </div>

        <aside className={styles.beside} aria-label="Your answers so far">
          <AnswerSheet {...answers} titleId="sheet-title" />
        </aside>
      </div>

      <dialog ref={panel} className={sheet.panel} aria-label="Your answers so far" onClose={() => setPanelOpen(false)} onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}>
        <button type="button" className={sheet.close} onClick={() => panel.current?.close()}>
          Close
        </button>
        {panelOpen ? <AnswerSheet {...answers} titleId="panel-title" /> : null}
      </dialog>
    </Shell>
  );
}
