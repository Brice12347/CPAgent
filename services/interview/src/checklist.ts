import { interview, type cases } from '@cpagent/contracts';
import type { InterviewPorts } from './ports.ts';
import type { Store } from './store.ts';

const factMap = (facts: cases.Fact[]): interview.FactMap => Object.fromEntries(facts.map((f) => [f.key, f.value]));

/**
 * Where the interview stands. The progress shown to the client, the agent's list of what to ask
 * and the decision to finish all use this, so they cannot disagree.
 */
export async function loadChecklist(ports: InterviewPorts, store: Store, caseId: string) {
  const recorded = await ports.listFacts(caseId);
  const facts = factMap(recorded);
  // Once the client supplies a deferred fact, the fact wins and the question is no longer open.
  // So is a note that they do not know something, if they said it afterwards.
  const answeredAfter = (n: interview.InterviewNote) => recorded.some((f) => f.key === n.factKey && new Date(f.createdAt) > new Date(n.createdAt));
  const notes = (await store.notes(caseId)).filter(
    (n) => !(n.kind === 'open_question' && n.factKey !== null && ((n.deferred && n.factKey in facts) || (saysCannotAnswer(n.text) && answeredAfter(n)))),
  );
  const deferred = new Set(notes.flatMap((n) => (n.deferred && n.factKey !== null ? [n.factKey] : [])));
  const identifiers = await ports.listIdentifiers(caseId);
  const remaining = interview.remainingItems(facts, identifiers, deferred);
  const collected = remaining.missingFacts.length === 0 && remaining.missingIdentifiers.length === 0;
  // After the interview only the CPA can accept a tax form, so it does not close over one that waits.
  const waiting = collected ? await ports.formsWaiting(caseId) : 0;
  return { facts, notes, deferred, identifiers, remaining, waiting, complete: collected && waiting === 0 };
}

/**
 * The part of the checklist asked about together: one W-2, the address, a person's details.
 * Anything else is a topic of its own.
 */
export const topicOf = (key: string): string => /^(.*\[\d+\]|taxpayer|spouse|address)\./.exec(key)?.[1] ?? key;

const CANNOT_ANSWER = [
  /\b(?:(?:do|did|does|have|could)(?:n['\u2019]?t| not)|can['\u2019]?t|can ?not|never)\b[^.?!]{0,30}\b(?:know|have|remember|recall|find|got|gotten|receive|received|locate|tell|say|access)\b/i,
  /\b(?:not (?:sure|certain)|unsure|no (?:idea|clue)|idk|dunno|unknown|forgot|forgotten|lost|missing|n\/a)\b/i,
];

/** True if the client's message says they do not know something or do not have it. */
export const saysCannotAnswer = (text: string): boolean => CANNOT_ANSWER.some((p) => p.test(text));

const PRIVATE_DETAIL = /\bprivate (?:detail|field)|\bsecure|\bSSN\b|\bITIN\b|social security|date of birth|routing number|account (?:number|type)/i;

/**
 * True if the agent's message asks for something that belongs in the private details. When the
 * message holds a question, only its last question counts: "Your SSN is saved. How many W-2s?"
 * asks about W-2s.
 */
export const asksForPrivateDetails = (text: string): boolean => PRIVATE_DETAIL.test(/[^.?!]*\?(?=[^?]*$)/.exec(text)?.[0] ?? text);
