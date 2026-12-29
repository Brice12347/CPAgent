'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import { get, isSaved, mayStillBeRunning, outcomeOf, post, waitForReply, withEarlyReads } from '../lib/client.ts';
import type { ApiResult } from '../lib/client.ts';
import { isBusy, stripOf } from '../lib/documents.ts';
import { fieldKey, groupAnswers, mergeSaved, rank, savedRows } from '../lib/record.ts';
import type { IdentifierSavedResponse, InterviewState, PortalView, SavedIdentifier, SecureAction } from '../lib/types.ts';
import { Activity } from './Activity.tsx';
import { AgentMark } from './AgentMark.tsx';
import { AnswerSheet } from './AnswerSheet.tsx';
import docStyles from './documents.module.css';
import { Finished } from './Finished.tsx';
import styles from './interview.module.css';
import type { ShellProps } from './Portal.tsx';
import { SecureTray } from './SecureTray.tsx';
import sheet from './sheet.module.css';
import { Shell } from './Shell.tsx';
import { TaxForms } from './TaxForms.tsx';
import { ArrowUp, ClipIcon, Headline, ui } from './ui.tsx';
import { useDocuments } from './useDocuments.ts';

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
const FORM_SAVED = 'Your form is in your answers. The interview could not continue just now: send a message to carry on.';
const FORM_DONE = 'The interview could not continue just now: send a message to carry on.';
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

  const docs = useDocuments(view.caseId);
  const forms = useRef<HTMLDialogElement>(null);
  const [formsOpen, setFormsOpen] = useState(false);
  /** True while the sheet that is open was opened during the interview: it stays, also if the interview ends meanwhile. */
  const [sheetLive, setSheetLive] = useState(false);
  const [shownDoc, setShownDoc] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  /** Files that failed and have been looked at: the line above the message box stops mentioning them. */
  const [seenFailures, setSeenFailures] = useState<ReadonlySet<string>>(new Set());
  /** What the interview has not heard yet: that the client is done with a form, and whether one was accepted. */
  const toTell = useRef<{ accepted: boolean } | null>(null);
  /** True while a turn runs, also between renders. */
  const inTurn = useRef(false);
  const strip = stripOf(docs.list, docs.sending.filter((s) => !s.problem).length, docs.sending.filter((s) => s.problem).length, seenFailures);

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
    inTurn.current = true;
    setRunning({ answered, saved: false });
    setRowsBefore(new Set(rows.map((r) => r.id)));
    setPending(true);
  }

  function end() {
    inTurn.current = false;
    setPending(false);
  }

  /** The last answer ends the interview, so it waits for files that are still on their way. */
  const afterFiles = <T,>(call: () => Promise<T>): Promise<T> => (latest.current.progress.remaining + latest.current.progress.identifiersRemaining <= 1 ? docs.settled().then(call) : call());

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
      end();
      return { saved: true };
    }
    const now = mayStillBeRunning(res.error) ? await waitForReply(read, onState) : null;
    end();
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

  // ---- Tax forms ----

  /**
   * Tells the interview that the client is done with a form, once no turn is running. It does not
   * end while a form waits, so it hears about forms that were turned down as well. Only the notice
   * is ever sent again: the decision itself went to the documents service.
   */
  async function tellInterview() {
    const news = toTell.current;
    if (!news || inTurn.current || latest.current.actions.some((a) => a.type === 'finished')) return;
    toTell.current = null;
    setNotice(null);
    const res = await turn(() => post<InterviewState>(`/api/cases/${view.caseId}/interview/document-confirmed`, news));
    // Refused because another turn was running, which is over now: it may not have seen the form.
    if (res.error === 'turn_in_progress' && !latest.current.replying) {
      note(news.accepted);
      return tellInterview();
    }
    if (res.error === 'interview_closed') return refresh();
    if (!res.saved && res.error !== 'unauthenticated' && res.error !== 'network') setNotice(news.accepted ? FORM_SAVED : FORM_DONE);
  }
  const note = (accepted: boolean) => (toTell.current = { accepted: accepted || (toTell.current?.accepted ?? false) });

  /** Reads the interview outside a turn, for example to show what a form has just added. */
  async function refresh() {
    if (inTurn.current) return;
    const res = await read();
    if (res.ok && !inTurn.current) show(res.data);
  }

  function onDecided(accepted: boolean, more: boolean) {
    note(accepted);
    // With other forms of the file still to decide, only the answers on the page are brought up to date.
    void (more ? refresh() : tellInterview());
  }

  // With every question answered, the interview only waits for tax forms. Once none is left, however
  // that came about (decided, removed, or a file that failed while the page was closed), it hears so.
  const nothingWaits = docs.loaded && docs.list.length > 0 && docs.sending.every((f) => f.problem) && !docs.list.some((d) => isBusy(d) || d.status === 'needs_review');
  useEffect(() => {
    if (!nothingWaits || latest.current.progress.remaining + latest.current.progress.identifiersRemaining > 0) return;
    note(false);
    if (!forms.current?.open) void tellInterview();
  }, [docs.list, nothingWaits]);

  // A form decided while CPAgent was writing: the interview hears of it as soon as that turn is over.
  useEffect(() => {
    inTurn.current = pending;
    if (!pending && !forms.current?.open) void tellInterview();
  }, [pending]);

  function openForms(id: string | null) {
    setShownDoc(id);
    setSeenFailures(new Set(docs.list.filter((d) => d.status === 'failed' || d.status === 'rejected').map((d) => d.id)));
    setFormsOpen(true);
    setSheetLive(!finished);
    // A file that has been in the works for long may be done by now.
    if (docs.stalled) docs.restart();
    if (!forms.current?.open) forms.current?.showModal();
  }

  // Files can be dropped anywhere on the page.
  useEffect(() => {
    if (finished) return;
    const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false;
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setDragging(true);
    };
    const leave = (e: DragEvent) => !e.relatedTarget && setDragging(false);
    const drop = (e: DragEvent) => {
      setDragging(false);
      if (!hasFiles(e)) return;
      e.preventDefault();
      openForms(null);
      void docs.add([...(e.dataTransfer?.files ?? [])]);
    };
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  });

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

  // The private details and the line about tax forms take their own space, so the page grows when they open. Someone
  // reading the newest message stays there; someone who scrolled up is left where they are.
  useEffect(() => {
    const page = document.documentElement;
    const fromBottom = page.scrollHeight - window.innerHeight - window.scrollY;
    if (fromBottom < 400 || Date.now() - newestAt.current < 1000) window.scrollTo({ top: page.scrollHeight });
  }, [trayOpen, needed.length, strip !== null]);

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
    const res = await turn(() => afterFiles(() => post<InterviewState>(`/api/cases/${view.caseId}/interview/messages`, { text })), text);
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
    const res = await withEarlyReads(() => afterFiles(() => post<IdentifierSavedResponse>(`/api/cases/${view.caseId}/identifiers`, { kind, subject: action.subject, value })), read, show);
    end();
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

  const taxForms = (
    <TaxForms
      dialog={forms}
      isOpen={formsOpen}
      docs={docs}
      taxYear={view.taxYear}
      collected={state.collected ?? []}
      readOnly={finished}
      justClosed={finished && sheetLive}
      dragging={dragging}
      shownId={shownDoc}
      onShow={setShownDoc}
      onDecided={onDecided}
      onRemoved={() => {
        note(false);
        void tellInterview();
      }}
      onRefresh={refresh}
      onClose={() => {
        setFormsOpen(false);
        setSheetLive(false);
        void tellInterview();
      }}
    />
  );

  // While the client is in the sheet, it is not taken away: the closing screen waits until they close it.
  if (finished && !sheetLive) {
    return (
      <Finished shell={shell} name={view.name} onForms={docs.list.some((d) => d.status !== 'rejected') ? () => openForms(null) : undefined}>
        {taxForms}
      </Finished>
    );
  }

  const ready = docs.list.filter((d) => d.status === 'needs_review');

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
              <p>
                Have a W-2, 1099-INT or 1099-DIV at hand? You can{' '}
                <button type="button" className={`${docStyles.link} ${docStyles.inText}`} onClick={() => openForms(null)}>
                  add it as a photo or PDF
                </button>{' '}
                instead of typing its numbers.
              </p>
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
              <div role="status">
                {strip && !finished ? (
                  <div className={docStyles.strip} data-waiting={strip.waiting ? '' : undefined}>
                    <span>{strip.text}</span>
                    <button type="button" className={docStyles.link} onClick={() => openForms(ready.length === 1 && strip.action !== 'Show' ? ready[0]!.id : null)}>
                      {strip.action}
                    </button>
                  </div>
                ) : null}
              </div>
              <form className={styles.composer} onSubmit={send}>
                <button type="button" className={styles.attach} onClick={() => openForms(null)} aria-label="Your tax forms" aria-haspopup="dialog" title="Add a tax form">
                  <ClipIcon />
                </button>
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

      {taxForms}
      {dragging && !formsOpen ? <div className={docStyles.drop}>Drop your tax form here</div> : null}
    </Shell>
  );
}
