import { interview } from '@cpagent/contracts';
import { shown } from '@cpagent/web-kit/forms.ts';
import type { Collected, DocumentEntry, Evidence, Fact, Message, TaxDocumentDetail, TaxForm } from './types.ts';

/** Where a value comes from, in words and as a place on the page. */
export type Source = { kind: 'chat' | 'document' | 'cpa' | 'unknown'; text: string; at: string; evidence: Evidence | null; /** Not certain: the reader was less than 90% sure. */ unsure?: true };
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

/** The reader's limit for a sure value (services/documents). */
export const SURE = 0.9;

/** The client's list speaks to the client. Here the same groups are read by the CPA. */
const GROUP_NAMES: Record<string, string> = { 'About you': 'Client', 'Your spouse': 'Spouse' };

const LABELS: Record<string, string> = { 'income.w2_count': 'W-2 forms', 'income.interest_count': 'Accounts that paid interest', 'income.dividends_count': 'Accounts that paid dividends', 'address.street': 'Street', 'dependents.any': 'Dependents', 'income.other_any': 'Any other income', 'deductions.wants_to_itemize': 'Itemize deductions', 'payments.estimated_any': 'Paid estimated tax', 'refund.direct_deposit': 'Direct deposit of a refund' };
/** A label for a fact that the client's own list does not have. */
export function labelOf(key: string): string {
  const def = interview.definitionFor(key);
  const item = /\[(\d+)\]/.exec(key);
  // What the catalog adds in brackets is written for the agent.
  const label = LABELS[key] ?? def?.label.replace(/ \(.*\)$/, '') ?? key;
  return item ? `${label} (item ${Number(item[1]) + 1})` : label;
}

/** A recorded value as text. */
export function valueText(key: string, value: unknown): string {
  const type = interview.definitionFor(key)?.type;
  if (type === 'money' && typeof value === 'number') return shown(value);
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (type === 'choice') return String(value).replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase());
  return typeof value === 'string' || typeof value === 'number' ? String(value) : JSON.stringify(value);
}

const sameWords = (onList: string | undefined, recorded: string) => (onList !== undefined && onList.toLowerCase() === recorded.toLowerCase() ? onList : recorded);

export const loaded = (documents: readonly DocumentEntry[]): TaxDocumentDetail[] => documents.flatMap((d) => (d.detail.ok ? [d.detail.data] : []));

/** The box a fact was read from. The fact names it as "W-2 box 1, page 1". */
function boxOf(fact: Fact, details: readonly TaxDocumentDetail[]): { form?: TaxForm; itemId?: string } {
  if (fact.source.type !== 'document') return {};
  const { documentId, formId, field } = fact.source;
  const doc = details.find((d) => d.id === documentId);
  const form = doc?.forms.find((f) => (formId ? f.id === formId : f.items.some((i) => i.key === fact.key)));
  const item = form?.items.find((i) => i.key === fact.key) ?? form?.items.find((i) => field === i.box || field.startsWith(`${i.box},`));
  return { ...(form ? { form } : {}), ...(item ? { itemId: item.id } : {}) };
}

export function sourceOf(fact: Fact, messages: readonly Message[], details: readonly TaxDocumentDetail[]): Source {
  const { source } = fact;
  if (source.type === 'answer') {
    const message = messages.find((m) => m.id === source.messageId);
    return { kind: 'chat', text: 'Said in the chat', at: message?.createdAt ?? fact.createdAt, evidence: message ? { type: 'message', id: message.id } : null };
  }
  if (source.type === 'cpa') return { kind: 'cpa', text: `You: ${source.note}`, at: fact.createdAt, evidence: null };
  const { form, itemId } = boxOf(fact, details);
  return {
    kind: 'document',
    text: source.field,
    at: fact.createdAt,
    evidence: details.some((d) => d.id === source.documentId) ? { type: 'document', documentId: source.documentId, ...(form ? { formId: form.id } : {}), ...(itemId ? { itemId } : {}) } : null,
    ...(source.confidence < SURE ? { unsure: true as const } : {}),
  };
}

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

/** The facts that count now, by key. */
export const activeFacts = (facts: readonly Fact[]): interview.FactMap => Object.fromEntries(facts.filter((f) => f.status === 'active').map((f) => [f.key, f.value]));

/** What the interview would ask for and nobody has given, for the CPA to add. */
export function missingAnswers(facts: readonly Fact[]): Array<{ key: string; label: string }> {
  const map = activeFacts(facts);
  return interview.applicableFacts(map).flatMap(({ key }) => (key in map ? [] : [{ key, label: labelOf(key) }]));
}
