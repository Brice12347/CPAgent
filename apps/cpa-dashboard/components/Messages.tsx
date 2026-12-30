'use client';

import type { useMessages } from '@cpagent/web-kit/useMessages.ts';
import { useLayoutEffect, useState } from 'react';
import type { FormEvent, RefObject } from 'react';
import styles from './evidence.module.css';
import { NotLoaded, Problem, When, ui } from './ui.tsx';

type Props = { messages: ReturnType<typeof useMessages>; shown: boolean; /** What scrolls around the messages. */ scroller: RefObject<HTMLDivElement | null>; clientName: string; readOnly: boolean };

/** Messages with the client, apart from the interview. */
export function Messages({ messages: { list, problem, sending, notSent, send }, shown, scroller, clientName, readOnly }: Props) {
  const [draft, setDraft] = useState('');

  // The newest message is at the foot.
  useLayoutEffect(() => {
    if (shown) scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [shown, list?.length]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const words = draft;
    if (!words.trim() || sending) return;
    // Anything typed while it was on its way is kept.
    if (await send(words)) setDraft((now) => (now.startsWith(words) ? now.slice(words.length).trimStart() : now));
  }

  return (
    <div className={styles.messages}>
      {problem ? <NotLoaded what="New messages" error={problem} /> : null}
      {!list && !problem ? <p className={ui.muted}>Loading the messages</p> : null}
      {list?.length === 0 ? <p>No messages yet.{readOnly ? '' : ` ${clientName} sees what you write here under Messages, the next time they open CPAgent.`}</p> : null}
      <ol className={styles.chat} role="log" aria-label="Messages">
        {list?.map((m) => (
          <li key={m.id} data-role={m.from}>
            <p className={styles.speaker}>
              {m.from === 'client' ? clientName : 'You'} <When iso={m.sentAt} time />
            </p>
            <p className={styles.said}>{m.text}</p>
          </li>
        ))}
      </ol>
      {readOnly ? (
        <p className={ui.muted}>This return is closed, so it takes no more messages.</p>
      ) : (
        <form className={styles.write} onSubmit={submit}>
          <label className={ui.field}>
            Write to {clientName}
            <textarea
              className={ui.input}
              rows={3}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              maxLength={4000}
              autoComplete="off"
              // Asks Grammarly to stay off: it sends what people type to its own servers.
              data-gramm="false"
              data-gramm_editor="false"
              data-enable-grammarly="false"
            />
          </label>
          <Problem>{notSent}</Problem>
          <div className={ui.buttons}>
            <button type="submit" className={ui.primary} disabled={!draft.trim() || sending}>
              {sending ? 'Sending' : 'Send'}
            </button>
            <span className={ui.muted}>CPAgent sends no email about it.</span>
          </div>
        </form>
      )}
    </div>
  );
}
