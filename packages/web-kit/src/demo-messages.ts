import type { Role, messaging } from '@cpagent/contracts';
import { json } from './api.ts';

/**
 * Demo mode's stand-in for the messaging service: made-up messages, kept in memory until the server
 * restarts. The other side answers the first message a few seconds after it is sent.
 */

type Thread = { messages: messaging.Message[]; read: number; answered: boolean };
type Start = { from: Role; text: string; /** How long ago, in minutes. */ ago: number };

const ANSWER: Record<Role, string> = { cpa: 'Thank you. I will look at it today.', client: 'Thanks, I will look for it tonight.' };

/** `start` gives the messages a return begins with. All of them are unread. */
export function createDemoMessages(me: Role, start: () => Record<string, Start[]>) {
  // Kept on globalThis, because the page and the API routes load this module separately.
  const shared = globalThis as { cpagentDemoMessages?: Map<string, Thread> };
  const add = (caseId: string, from: Role, text: string, ago = 0, id: string = crypto.randomUUID()): messaging.Message => ({ id, caseId, from, text, sentAt: new Date(Date.now() - ago * 60_000).toISOString() });
  const threads = () =>
    (shared.cpagentDemoMessages ??= new Map(Object.entries(start()).map(([caseId, all]) => [caseId, { messages: all.map((m) => add(caseId, m.from, m.text, m.ago)), read: 0, answered: false }])));
  const thread = (caseId: string): Thread => {
    const found = threads().get(caseId) ?? { messages: [], read: 0, answered: false };
    threads().set(caseId, found);
    return found;
  };

  return {
    list: (caseId: string) => json(200, thread(caseId).messages),
    send(caseId: string, { id, text }: messaging.SendMessageRequest) {
      if (/\d{3}-?\d{2}-?\d{4}|\d{9,}/.test(text)) return json(400, { error: 'identifier_in_message' });
      const t = thread(caseId);
      const already = t.messages.find((m) => m.id === id);
      if (already) return json(200, already);
      const made = add(caseId, me, text, 0, id);
      t.messages.push(made);
      const other: Role = me === 'cpa' ? 'client' : 'cpa';
      if (!t.answered) setTimeout(() => t.messages.push(add(caseId, other, ANSWER[other])), 5000);
      t.answered = true;
      return json(201, made);
    },
    markRead(caseId: string) {
      const t = thread(caseId);
      t.read = t.messages.length;
      return json(200, { ok: true });
    },
    unread: (): messaging.Unread[] => [...threads()].map(([caseId, t]) => ({ caseId, count: t.messages.slice(t.read).filter((m) => m.from !== me).length })).filter((u) => u.count > 0),
  };
}
export type DemoMessages = ReturnType<typeof createDemoMessages>;
