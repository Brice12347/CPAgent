'use client';

import { useMessages } from '@cpagent/web-kit/useMessages.ts';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { ClientReturn } from '../lib/types.ts';
import styles from './messages.module.css';
import { MessageIcon, ui } from './ui.tsx';

const when = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/**
 * The messages of all the client's returns, one shown at a time. It belongs to the screen, not to the
 * sheet: what the client has written, and whether it was sent, outlast the change to the closing screen.
 */
export function useClientMessages(returns: ClientReturn[]) {
  const [open, setOpen] = useState(false);
  const [caseId, setCaseId] = useState(returns[0]!.caseId);
  /** What is written and not sent, by return. */
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const messages = useMessages(caseId, 'client', open);
  const newIn = (id: string) => messages.waiting.find((u) => u.caseId === id)?.count ?? 0;
  return {
    ...messages,
    returns,
    caseId,
    choose: setCaseId,
    open,
    /** Opens on what is new, if anything is. */
    setOpen(next: boolean) {
      if (next && newIn(caseId) === 0) setCaseId(returns.find((r) => newIn(r.caseId) > 0)?.caseId ?? caseId);
      setOpen(next);
    },
    newIn,
    total: returns.reduce((sum, r) => sum + newIn(r.caseId), 0),
    draft: drafts[caseId] ?? '',
    setDraft: (change: (now: string) => string) => setDrafts((all) => ({ ...all, [caseId]: change(all[caseId] ?? '') })),
  };
}
export type ClientMessages = ReturnType<typeof useClientMessages>;

/**
 * Messages with the client's CPA: a control in the bar that says when one is waiting, and a sheet
 * over the page. They are apart from the interview, and the sheet says so.
 */
export function Messages({ messages, compact = false }: { messages: ClientMessages; /** On a phone, a picture stands for the word: for a bar that holds more. */ compact?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const { returns, caseId, choose, open, setOpen, newIn, total, list, problem, sending, notSent, send, draft, setDraft } = messages;

  // Keyboard and screen reader users start at the top of the sheet. A field would bring up a phone's keyboard.
  useEffect(() => {
    if (open) heading.current?.focus();
  }, [open]);

  // The newest message is at the foot.
  useLayoutEffect(() => {
    if (open) body.current?.scrollTo({ top: body.current.scrollHeight });
  }, [open, caseId, list?.length]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const words = draft;
    if (!words.trim() || sending) return;
    // Anything typed while it was on its way is kept.
    if (await send(words)) setDraft((now) => (now.startsWith(words) ? now.slice(words.length).trimStart() : now));
  }

  return (
    <>
      <button
        type="button"
        className={`${ui.quiet} ${styles.opener}${compact ? ` ${styles.compact}` : ''}`}
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(true);
          dialog.current?.showModal();
        }}
      >
        <MessageIcon />
        <span className={styles.word}>Messages</span>
        <span role="status">
          {total > 0 && !open ? (
            <span className={styles.new}>
              {total}
              <span className={styles.word}> new</span>
              <span className={ui.visuallyHidden}> from your CPA</span>
            </span>
          ) : null}
        </span>
      </button>

      <dialog ref={dialog} className={styles.sheet} aria-labelledby="messages-title" onClose={() => setOpen(false)} onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}>
        <div className={styles.top}>
          <div>
            <h2 id="messages-title" ref={heading} tabIndex={-1}>
              Messages with your CPA
            </h2>
            <p>Your CPA reads what you write here. CPAgent does not, so answer its questions in the interview.</p>
          </div>
          <button type="button" className={styles.close} onClick={() => dialog.current?.close()}>
            Close
          </button>
        </div>
        <div className={styles.body} ref={body}>
          {returns.length > 1 ? (
            <label className={styles.which}>
              About your
              <select className={ui.input} value={caseId} disabled={sending} onChange={(e) => choose(e.target.value)}>
                {returns.map((r) => (
                  <option key={r.caseId} value={r.caseId}>
                    {r.taxYear} return{r.caseId !== caseId && newIn(r.caseId) > 0 ? ` (${newIn(r.caseId)} new)` : ''}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {problem ? (
            <p className={ui.error} role="alert">
              {problem === 'unauthenticated' ? 'Your session has ended. Sign in again.' : 'New messages could not be loaded. We will try again in a moment.'}
            </p>
          ) : null}
          {!list && !problem ? <p className={ui.hint}>Loading your messages</p> : null}
          {list?.length === 0 ? <p>No messages yet. If you have a question for your CPA, write it below.</p> : null}
          <ol className={styles.list} role="log" aria-label="Messages">
            {list?.map((m) => (
              <li key={m.id} data-mine={m.from === 'client' ? '' : undefined}>
                <p className={styles.by}>
                  {m.from === 'client' ? 'You' : 'Your CPA'}, <time dateTime={m.sentAt}>{when(m.sentAt)}</time>
                </p>
                <p className={styles.words}>{m.text}</p>
              </li>
            ))}
          </ol>
        </div>
        <form className={styles.write} onSubmit={submit}>
          <label htmlFor="message-to-cpa" className={ui.label}>
            Write to your CPA
          </label>
          <textarea
            id="message-to-cpa"
            className={styles.input}
            rows={3}
            value={draft}
            onChange={(e) => {
              const { value } = e.target;
              setDraft(() => value);
            }}
            maxLength={4000}
            autoComplete="off"
            aria-describedby="message-hint"
            // Asks Grammarly to stay off: it sends what people type to its own servers.
            data-gramm="false"
            data-gramm_editor="false"
            data-enable-grammarly="false"
          />
          {notSent ? (
            <p className={ui.error} role="alert">
              {notSent}
            </p>
          ) : null}
          <div className={styles.foot}>
            <p id="message-hint" className={ui.hint}>
              Please leave out Social Security and account numbers.
            </p>
            <button type="submit" className={ui.primary} disabled={!draft.trim() || sending}>
              {sending ? 'Sending' : 'Send'}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
