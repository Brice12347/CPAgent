import { interview } from '@cpagent/contracts';
import type { cases, documents } from '@cpagent/contracts';
import { shown } from './names.ts';
import type { DocumentEntry, Evidence } from './types.ts';

type Fact = cases.Fact;
type Message = interview.ChatMessage;
type TaxDocumentDetail = documents.DocumentDetail;
type TaxForm = documents.DocumentForm;

/** Where a value comes from, in words and as a place on the page. */
export type Source = { kind: 'chat' | 'document' | 'cpa' | 'unknown'; text: string; at: string; evidence: Evidence | null; /** Not certain: the reader was less than 90% sure. */ unsure?: true };

/** The reader's limit for a sure value (services/documents). */
export const SURE = 0.9;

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

/** The facts that count now, by key. */
export const activeFacts = (facts: readonly Fact[]): interview.FactMap => Object.fromEntries(facts.filter((f) => f.status === 'active').map((f) => [f.key, f.value]));

/** What the interview would ask for and nobody has given, for the CPA to add. */
export function missingAnswers(facts: readonly Fact[]): Array<{ key: string; label: string }> {
  const map = activeFacts(facts);
  return interview.applicableFacts(map).flatMap(({ key }) => (key in map ? [] : [{ key, label: labelOf(key) }]));
}
