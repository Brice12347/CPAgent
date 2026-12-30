'use client';

import type { Role, messaging } from '@cpagent/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { get, post } from './client.ts';
import { isUncertain, merged, sendProblem } from './messages.ts';
import type { Message } from './messages.ts';

/** Seconds between looks for something new: often while the messages are open, seldom otherwise. */
const OPEN = 15;
const SHUT = 60;

/**
 * The messages of one return, which may change to another. It asks how many are unread, which holds
 * no words, and reads the messages only when they are opened or there is something new: every
 * reading is audited. It stops while the page is out of view. `open` means in front of the reader:
 * what is loaded then counts as read.
 */
export function useMessages(caseId: string, me: Role, open: boolean) {
  const [lists, setLists] = useState<Record<string, Message[]>>({});
  /** Unread messages in all of the reader's returns. */
  const [waiting, setWaiting] = useState<messaging.Unread[]>([]);
  /** Why the messages could not be read, if they could not. */
  const [problem, setProblem] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [notSent, setNotSent] = useState<string | null>(null);
  /** The last message that did not get through. The same words go out under the same id. */
  const last = useRef<{ id: string; caseId: string; text: string } | null>(null);

  const add = useCallback((id: string, loaded: readonly Message[]) => setLists((all) => ({ ...all, [id]: merged(all[id] ?? [], loaded) })), []);

  /** `reading` says whether these messages are still in front of the reader. Returns whether they were read. */
  const look = useCallback(
    async (reading: () => boolean, again: boolean): Promise<boolean> => {
      const counts = await get<messaging.Unread[]>('/api/messages/unread');
      if (counts.ok) setWaiting(counts.data);
      if (!reading()) return false;
      if (!counts.ok) setProblem(counts.error);
      const count = counts.ok ? counts.data.find((u) => u.caseId === caseId)?.count : undefined;
      if (!again && !count) {
        if (counts.ok) setProblem(null);
        return true;
      }
      const res = await get<Message[]>(`/api/cases/${caseId}/messages`);
      if (!reading()) return false;
      if (!res.ok) {
        setProblem(res.error);
        return false;
      }
      add(caseId, res.data);
      if (counts.ok) setProblem(null);
      const newest = res.data.findLast((m) => m.from !== me);
      if (count && newest && (await post(`/api/cases/${caseId}/messages/read`, { upTo: newest.id })).ok) setWaiting((all) => all.filter((u) => u.caseId !== caseId));
      return true;
    },
    [caseId, me, add],
  );

  useEffect(() => {
    let over = false;
    let looking = false;
    // Read once at every opening: a message of the reader's own, sent elsewhere, is never unread.
    let again = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const go = async () => {
      clearTimeout(timer);
      if (over || looking || document.hidden) return;
      looking = true;
      if (await look(() => open && !over && !document.hidden, again)) again = false;
      looking = false;
      if (!over) timer = setTimeout(go, (open ? OPEN : SHUT) * 1000);
    };
    void go();
    document.addEventListener('visibilitychange', go);
    return () => {
      over = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', go);
    };
  }, [look, open]);

  // What went wrong with one return says nothing about another.
  useEffect(() => {
    setProblem(null);
    setNotSent(null);
  }, [caseId]);

  /** Sends a message. Returns whether it went in; if not, the words stay with the writer. */
  async function send(words: string): Promise<boolean> {
    const text = words.trim();
    const path = `/api/cases/${caseId}/messages`;
    const message = last.current?.text === text && last.current.caseId === caseId ? last.current : { id: crypto.randomUUID(), caseId, text };
    last.current = message;
    setSending(true);
    setNotSent(null);
    const once = () => post<Message>(path, { id: message.id, text });
    let res = await once();
    if (!res.ok && isUncertain(res.error)) res = await once();
    let sent = res.ok ? [res.data] : null;
    if (!res.ok && isUncertain(res.error)) {
      // The answers were lost, not necessarily the message. The thread knows.
      const thread = await get<Message[]>(path);
      if (thread.ok && thread.data.some((m) => m.id === message.id)) sent = thread.data;
    }
    setSending(false);
    if (!sent) {
      if (!res.ok) setNotSent(sendProblem(res.error));
      return false;
    }
    last.current = null;
    const now = sent;
    setLists((all) => ({ ...all, [caseId]: merged(now, all[caseId] ?? []) }));
    return true;
  }

  return { list: lists[caseId] ?? null, waiting, unread: waiting.find((u) => u.caseId === caseId)?.count ?? 0, problem, sending, notSent, send };
}
