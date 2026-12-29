import { labelOf } from './answers.ts';
import type { AnswerGroup } from './answers.ts';
import type { Computed, Summary, TaxLine } from './types.ts';

/** The computed return in words. Every number on it comes from the tax engine: nothing is worked out here. */

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
export const dollars = (n: number): string => usd.format(n);
export const counted = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

const lineOf = (r: Computed, id: string) => r.lines.find((l) => l.id === id);
/** The assumptions that numbers rest on. The other questions change no line. */
export const assumed = (r: Computed) => r.toConfirm.filter((c) => c.assumed !== null);

/** What comes out, and never without what it rests on. */
export function resultText({ status, refund, owed, assumptions: n }: Summary['result']): string {
  if (status === 'incomplete' || refund === null || owed === null) return 'The refund or the amount owed cannot be worked out yet.';
  const result = refund > 0 ? `Refund of ${dollars(refund)}` : owed > 0 ? `Amount owed of ${dollars(owed)}` : 'No refund and nothing owed';
  return n === 0 ? `${result}.` : `${result}, if ${counted(n, 'assumption')} ${n === 1 ? 'holds' : 'hold'}.`;
}
export const outcome = (r: Computed): string => resultText({ status: r.status, refund: lineOf(r, '1040.34')?.value ?? null, owed: lineOf(r, '1040.37')?.value ?? null, assumptions: assumed(r).length });

/** The headings of Form 1040, with the first line under each. */
const PARTS: Array<[name: string, from: string]> = [['Income', '1a'], ['Tax and credits', '11b'], ['Payments and refundable credits', '25a'], ['Refund', '34'], ['Amount you owe', '37']];

export type LinePart = { name: string; lines: TaxLine[] };
/** The lines to show under the form's own headings, in the engine's order: that of the paper. It needs all lines, because the first of a part may be one that is not shown. */
export function partsOf(lines: readonly TaxLine[], show: (l: TaxLine) => boolean = () => true): LinePart[] {
  const parts: LinePart[] = [];
  for (const line of lines) {
    const starts = line.form === '1040' ? PARTS.find(([, from]) => from === line.line)?.[0] : undefined;
    if (line.form === 'schedule_b' && parts.at(-1)?.name !== 'Schedule B') parts.push({ name: 'Schedule B', lines: [] });
    else if (starts || parts.length === 0) parts.push({ name: starts ?? 'Form 1040', lines: [] });
    parts.at(-1)!.lines.push(line);
  }
  return parts.map((p) => ({ ...p, lines: p.lines.filter(show) })).filter((p) => p.lines.length > 0);
}

/** The lines worth reading first: those with an amount or a list of payers. */
export const hasAmount = (l: TaxLine): boolean => Boolean(l.value) || (l.payers?.length ?? 0) > 0;
export function othersText(lines: readonly TaxLine[]): string {
  const rest = lines.filter((l) => !hasAmount(l));
  const empty = rest.filter((l) => l.value === null).length;
  const zero = rest.length - empty;
  const said = [empty > 0 ? `${counted(empty, 'line')} ${empty === 1 ? 'is' : 'are'} empty` : '', zero > 0 ? `${counted(zero, 'line')} ${zero === 1 ? 'is' : 'are'} $0` : ''].filter(Boolean);
  return said.length > 0 ? `${said.join(' and ')}.` : '';
}

/** An answer a line uses. `groups` is null when the answers could not be loaded. */
export function answerOf(key: string, groups: readonly AnswerGroup[] | null): { label: string; value: string | null } {
  for (const g of groups ?? []) {
    const row = g.rows.find((r) => r.key === key);
    if (row) return { label: /\[\d+\]/.test(key) ? `${g.name}: ${row.label}` : row.label, value: row.value };
  }
  return { label: labelOf(key), value: null };
}

export const lineName = (l: TaxLine): string => `${l.form === 'schedule_b' ? 'Schedule B line' : 'Line'} ${l.line}`;
/** What something missing does to the lines. A list of payers can be there and still lack something. */
export function effectOf(need: Computed['needs'][number], r: Computed): string {
  const lines = need.lines.flatMap((id) => lineOf(r, id) ?? []);
  const empty = lines.filter((l) => !l.payers?.length);
  const lists = lines.filter((l) => l.payers?.length).map((l) => `The list on ${lineName(l)} is incomplete because of this.`);
  return [empty.length > 0 ? `${empty.length === 1 ? `${lineName(empty[0]!)} stays` : `${empty.length} lines stay`} empty because of this.` : '', ...lists].filter(Boolean).join(' ');
}
/** Where a line's rule is published. */
export const publishedIn = (l: TaxLine, r: Computed) => l.citations.flatMap((c) => {
  const source = r.sources.find((s) => s.id === c.source);
  return source ? [{ source, section: c.section }] : [];
});
export const drafts = (r: Computed) => r.sources.filter((s) => s.status === 'draft');
