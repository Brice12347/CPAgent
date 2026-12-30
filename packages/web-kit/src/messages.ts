import type { messaging } from '@cpagent/contracts';

/** What both apps need to show and send messages between the CPA and a client. */

export type Message = messaging.Message;

/** Errors after which nobody knows whether the message went in. Sending it again with the same id is safe. */
const UNCERTAIN = new Set(['timeout', 'service_unavailable', 'network', 'request_failed']);
export const isUncertain = (error: string): boolean => UNCERTAIN.has(error);

const PROBLEMS: Record<string, string> = {
  identifier_in_message: 'This was not sent, because it looks like it holds a Social Security or account number. Those belong only under Private details. If it is a phone number, write it with dashes.',
  case_closed: 'This was not sent. The return is closed, so it takes no more messages.',
  unauthenticated: 'Your session has ended. Sign in again.',
};
export const sendProblem = (error: string): string =>
  PROBLEMS[error] ?? (isUncertain(error) ? 'We could not check whether this was sent. Send it again as it is: it will not arrive twice.' : 'This was not sent. Try again in a minute.');

/**
 * The messages from the service, with any that only this page knows of at the end: one sent while
 * the list was on its way. Messages are never edited or removed, so nothing else can differ.
 */
export function merged(known: readonly Message[], loaded: readonly Message[]): Message[] {
  const ids = new Set(loaded.map((m) => m.id));
  return [...loaded, ...known.filter((m) => !ids.has(m.id))];
}
