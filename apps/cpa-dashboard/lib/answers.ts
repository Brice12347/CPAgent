import { labelOf, sourceOf, valueText } from '@cpagent/findings/facts.ts';
import type { Source } from '@cpagent/findings/facts.ts';
import type { Collected, Fact, Message, TaxDocumentDetail } from './types.ts';

export { SURE, activeFacts, labelOf, loaded, missingAnswers, sourceOf, valueText } from '@cpagent/findings/facts.ts';
export type { Source } from '@cpagent/findings/facts.ts';

export type AnswerRow = {
  key: string;
  label: string;
  /** Null when the client could not say: the item is left for the CPA. */
  value: string | null;
  fact: Fact | null;
  source: Source | null;
  /** Values it replaced, newest first. */
  earlier: Array<{ id: string; value: string; source: Source }>;
};
export type AnswerGroup = { id: string; name: string; rows: AnswerRow[] };

/** The client's list speaks to the client. Here the same groups are read by the CPA. */
const GROUP_NAMES: Record<string, string> = { 'About you': 'Client', 'Your spouse': 'Spouse' };

const sameWords = (onList: string | undefined, recorded: string) => (onList !== undefined && onList.toLowerCase() === recorded.toLowerCase() ? onList : recorded);

/**
 * The recorded answers in the order and groups the client sees, each with its source and what it
 * replaced. A recorded fact the client's list leaves out (a spouse after the filing status changed,
 * for example) comes last, because nothing on file may go unseen.
 */
export function answerGroups(collected: readonly Collected[], facts: readonly Fact[], messages: readonly Message[], details: readonly TaxDocumentDetail[]): AnswerGroup[] {
  const byId = new Map(facts.map((f) => [f.id, f]));
  const active = new Map(facts.filter((f) => f.status === 'active').map((f) => [f.key, f]));
  const earlier = (fact: Fact | null) => {
    const out: AnswerRow['earlier'] = [];
    const seen = new Set<string>();
    for (let f = fact?.supersedes ? byId.get(fact.supersedes) : undefined; f && !seen.has(f.id); f = f.supersedes ? byId.get(f.supersedes) : undefined) {
      seen.add(f.id);
      out.push({ id: f.id, value: valueText(f.key, f.value), source: sourceOf(f, messages, details) });
    }
    return out;
  };
  const row = (key: string, label: string, fact: Fact | null, onList?: string): AnswerRow => ({
    key,
    label,
    // The client's list writes a name typed in lower case with capitals. Anything else is shown as it is recorded.
    value: fact ? sameWords(onList, valueText(key, fact.value)) : null,
    fact,
    source: fact ? sourceOf(fact, messages, details) : null,
    earlier: earlier(fact),
  });
  const groups: AnswerGroup[] = [];
  for (const c of collected) {
    const id = /^(.*\[\d+\])/.exec(c.key)?.[1] ?? c.group;
    const name = GROUP_NAMES[c.group] ?? c.group;
    let group = groups.find((g) => g.name === name);
    if (!group) groups.push((group = { id, name, rows: [] }));
    group.rows.push(row(c.key, c.label, active.get(c.key) ?? null, c.value));
  }
  const listed = new Set(collected.map((c) => c.key));
  const rest = [...active.values()].filter((f) => !listed.has(f.key));
  if (rest.length > 0) groups.push({ id: 'rest', name: 'Also on file', rows: rest.map((f) => row(f.key, labelOf(f.key), f)) });
  return groups;
}
