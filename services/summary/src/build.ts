import { interview } from '@cpagent/contracts';
import type { cases, documents, summary, tax, vault } from '@cpagent/contracts';
import { attentionOf } from '@cpagent/findings/attention.ts';
import { SURE, labelOf, valueText } from '@cpagent/findings/facts.ts';
import { formTitle, shown } from '@cpagent/findings/names.ts';

type Input = {
  status: cases.CaseStatus;
  /** Every fact, also the ones that were replaced. */
  facts: readonly cases.Fact[];
  computed: tax.CaseReturn;
  notes: readonly interview.InterviewNote[];
  documents: readonly documents.DocumentDetail[];
  identifiers: readonly vault.IdentifierSummary[];
  now: Date;
};

/** The income that comes on a form for each payer. */
const PAPERS = [
  { prefix: 'income.w2', count: 'income.w2_count', name: 'employer_name', form: 'W-2' },
  { prefix: 'income.interest', count: 'income.interest_count', name: 'payer', form: '1099-INT' },
  { prefix: 'income.dividends', count: 'income.dividends_count', name: 'payer', form: '1099-DIV' },
] as const;

const FORM_TITLES: Record<tax.TaxForm, string> = { '1040': 'Form 1040', schedule_b: 'Schedule B' };

export function buildSummary({ status, facts, computed: r, notes, documents: papers, identifiers, now }: Input): summary.CaseSummary {
  const active = new Map(facts.filter((f) => f.status === 'active').map((f) => [f.key, f]));
  const byId = new Map(facts.map((f) => [f.id, f]));
  const value = (key: string) => active.get(key)?.value;
  const text = (key: string) => (typeof value(key) === 'string' ? interview.capitalized(value(key) as string) : null);

  /** The items there are: as many as the client said, and every one that has a value. */
  const itemsOf = (p: (typeof PAPERS)[number]): number[] => {
    const count = value(p.count);
    const recorded = [...active.keys()].flatMap((k) => (k.startsWith(`${p.prefix}[`) ? [Number(/\[(\d+)\]/.exec(k)![1])] : []));
    return [...new Set([...Array.from({ length: Math.min(typeof count === 'number' ? count : 0, 20) }, (_, i) => i), ...recorded])].sort((a, b) => a - b);
  };
  /** A form of income by its payer, for example "W-2 from Acme", or by its number while the payer is not known. */
  const itemName = (p: (typeof PAPERS)[number], index: number) => {
    const name = text(`${p.prefix}[${index}].${p.name}`);
    // Two forms can come from the same employer or payer.
    const shared = itemsOf(p).filter((i) => text(`${p.prefix}[${i}].${p.name}`) === name).length > 1;
    return name ? `${p.form} from ${name}${shared ? ` (${index + 1})` : ''}` : `${p.form} ${index + 1}`;
  };
  function label(key: string): string {
    const found = /^(.*)\[(\d+)\]\./.exec(key);
    const paper = found && PAPERS.find((p) => p.prefix === found[1]);
    return paper ? `${labelOf(key).replace(/ \(item \d+\)$/, '')}, ${itemName(paper, Number(found[2]))}` : labelOf(key);
  }
  const PROPER = /\.(?:first_name|last_name|street|city|employer_name|payer)$/;
  const shownValue = (f: cases.Fact) => (PROPER.test(f.key) && typeof f.value === 'string' ? interview.capitalized(f.value) : valueText(f.key, f.value));

  function sourceText({ source }: cases.Fact): string {
    if (source.type === 'answer') return 'Said in the chat';
    if (source.type === 'cpa') return `Entered by you: ${source.note}`;
    const form = papers.find((d) => d.id === source.documentId)?.forms.find((x) => x.id === source.formId);
    // The field names the box as "W-2 box 1, page 1", and the title of the form already says W-2.
    return form ? `${formTitle(form)}, ${source.field.replace(/^(?:W-2|1099-[A-Z]+),?\s*/, '')}` : source.field;
  }
  const sourced = (f: cases.Fact): summary.SourcedValue => ({
    label: label(f.key),
    value: shownValue(f),
    source: sourceText(f),
    at: f.createdAt,
    uncertain: f.source.type === 'document' && f.source.confidence < SURE,
  });
  const valuesOf = (keys: readonly string[]) => keys.flatMap((k) => active.get(k) ?? []).map(sourced);
  const publishedIn = (citations: ReadonlyArray<{ source: string; section: string }>) =>
    citations.flatMap((c) => {
      const s = r.sources.find((x) => x.id === c.source);
      return s ? [{ title: s.title, section: c.section, url: s.url }] : [];
    });

  // ---- 1. Reasoning ----

  const lineOf = (id: string) => r.lines.find((l) => l.id === id);
  const statement = new Map(r.toConfirm.map((c) => [c.id, c.statement]));
  const assumes = (l: tax.TaxLine) => l.assumptions.flatMap((id) => statement.get(id) ?? []);
  const inFull = (l: tax.TaxLine) => Boolean(l.value) || Boolean(l.payers?.length);
  const lines = r.lines.filter(inFull).map((l): summary.SummaryLine => ({
    form: l.form,
    line: l.line,
    label: l.label,
    value: l.value,
    payers: (l.payers ?? []).map(({ payer, amount }) => ({ payer: payer && interview.capitalized(payer), amount })),
    why: l.rule ?? l.reason ?? '',
    values: valuesOf(l.facts),
    uses: l.lines.flatMap((id) => lineOf(id) ?? []).map((u) => ({ form: u.form, line: u.line, value: u.value })),
    assumes: assumes(l),
    publishedIn: publishedIn(l.citations),
  }));
  function grouped(some: readonly tax.TaxLine[], why: (l: tax.TaxLine) => string): summary.LineGroup[] {
    const groups = new Map<string, summary.LineGroup>();
    for (const l of some) {
      const group = { form: l.form, lines: [l.line], why: why(l), assumes: assumes(l) };
      const id = JSON.stringify([group.form, group.why, group.assumes]);
      const same = groups.get(id);
      if (same) same.lines.push(l.line);
      else groups.set(id, group);
    }
    return [...groups.values()];
  }
  const needText = (l: tax.TaxLine) => l.payers && l.needs.length === 0 ? 'There is no payer to list.' : l.needs.flatMap((id) => r.needs.find((n) => n.id === id)?.text ?? []).join(' ') || (l.reason ?? '');

  // ---- 2 to 4. What the CPA has to look at ----

  // The same rules as the list on the CPA's page, so the two do not disagree. Only the consent is left out: it is about the interview, not the return.
  const found = attentionOf(
    {
      // A closed return is read like one in review: what is missing in it stays worth knowing.
      case: { status: status === 'closed' ? 'in_review' : status },
      interview: { ok: true, data: { messages: [] } },
      notes: { ok: true, data: [...notes] },
      facts: { ok: true, data: [...facts] },
      documents: { ok: true, data: papers.map((d) => ({ doc: d, detail: { ok: true, data: d } })) },
      identifiers: { ok: true, data: [...identifiers] },
      consents: { ok: true, data: [] },
    },
    now,
  );
  const item = ({ what, text }: summary.SummaryItem): summary.SummaryItem => ({ what, text });
  const isPaper = (a: { what: string }) => a.what === 'Missing document';

  /** What the client answered differently before, the last one first. What the CPA changed, they know. */
  const changed = [...active.values()].flatMap((f) => {
    const before: string[] = [];
    for (let now = f, seen = 0; now.supersedes && now.source.type !== 'cpa' && seen < facts.length; seen++) {
      const earlier = byId.get(now.supersedes);
      if (!earlier || earlier.source.type === 'cpa') break;
      if (shownValue(earlier) !== shownValue(now)) before.push(shownValue(earlier));
      now = earlier;
    }
    return before.length === 0 ? [] : [{ what: 'Answer changed', text: `${label(f.key)}: ${shownValue(f)}. Before that: ${before.join(', ')}.` }];
  });

  const unusual: summary.SummaryItem[] = [];
  const missing: summary.SummaryItem[] = [];
  const money = (key: string) => (typeof value(key) === 'number' ? (value(key) as number) : null);
  for (const p of PAPERS) {
    for (const i of itemsOf(p)) {
      const at = (field: string) => `${p.prefix}[${i}].${field}`;
      const name = itemName(p, i);
      const covered = papers.some((d) => d.forms.some((form) => form.decision === 'accepted' && form.items.some((x) => x.key?.startsWith(`${p.prefix}[${i}].`))));
      if (!covered) missing.push({ what: `No accepted ${p.form}`, text: `No accepted form covers the ${name}, so its amounts were not compared with a paper.` });
      const [wages, held] = [money(at('wages')), money(at('federal_withholding'))];
      if (wages !== null && held !== null) {
        if (held > 0 && held >= wages) unusual.push({ what: 'Unusual amount', text: `${name}: the federal tax withheld (${shown(held)}) is not less than the wages (${shown(wages)}).` });
        else if (held === 0 && wages > 0) unusual.push({ what: 'Unusual amount', text: `${name}: no federal tax was withheld from ${shown(wages)} of wages.` });
      }
      const [ordinary, qualified] = [money(at('ordinary')), money(at('qualified'))];
      if (ordinary !== null && qualified !== null && qualified > ordinary) {
        unusual.push({ what: 'Unusual amount', text: `${name}: the qualified dividends (${shown(qualified)}) are more than the ordinary dividends (${shown(ordinary)}) they are a part of. One of the two is wrong.` });
      }
    }
  }
  if (value('income.other_any') === true) missing.push({ what: 'Other income', text: 'The client has income besides wages, interest and dividends. CPAgent reads no forms for it.' });
  if (value('deductions.wants_to_itemize') === true) missing.push({ what: 'Itemized deductions', text: 'The client wants to itemize. CPAgent has not asked for the records.' });
  if (value('payments.estimated_any') === true) missing.push({ what: 'Estimated tax payments', text: `The client made estimated payments for ${r.taxYear}. CPAgent has not asked for the records.` });

  /** Whether something the engine needs is said above already. When in doubt it is said again: it keeps the return from being finished. */
  const said = (n: tax.TaxNeed): boolean => {
    if (n.id.startsWith('conflict:')) return found.some((a) => a.what === 'Two different values' && n.facts.includes(a.fill ?? ''));
    if (n.id.startsWith('fact:')) return !n.facts.some((k) => active.has(k));
    return n.id.startsWith('qualified_over_ordinary:');
  };
  const needs = r.needs.filter((n) => !said(n));
  const lineNames = (ids: readonly string[]) => {
    const names = r.lines.filter((l) => ids.includes(l.id)).map((l) => (l.form === '1040' ? l.line : `Schedule B ${l.line}`));
    return `${names.length === 1 ? 'Line' : 'Lines'} ${names.join(', ')}`;
  };

  /** Printed with their source beside a line. All the others are listed at the end, those behind a $0 included. */
  const printed = new Set(r.lines.filter(inFull).flatMap((l) => l.facts));
  return {
    caseId: r.caseId,
    taxYear: r.taxYear,
    caseStatus: status,
    preparedAt: now.toISOString(),
    result: { status: r.status, refund: lineOf('1040.34')?.value ?? null, owed: lineOf('1040.37')?.value ?? null, assumptions: r.toConfirm.filter((c) => c.assumed !== null).length },
    forms: [
      { form: '1040', title: FORM_TITLES['1040'], used: true, why: 'It is the return of every individual.' },
      { form: 'schedule_b', title: FORM_TITLES.schedule_b, used: r.scheduleB.required, why: r.scheduleB.reason },
    ],
    lines,
    zeros: grouped(r.lines.filter((l) => l.value === 0), (l) => l.rule ?? ''),
    empty: grouped(r.lines.filter((l) => l.value === null && !l.payers?.length), needText),
    otherValues: [...active.values()].filter((f) => !printed.has(f.key)).map(sourced),
    flagged: [...found.filter((a) => a.group !== 'ask').map(item), ...unusual, ...changed],
    missingDocuments: [...found.filter((a) => a.group === 'ask' && isPaper(a)).map(item), ...missing],
    openQuestions: [...found.filter((a) => a.group === 'ask' && !isPaper(a)).map(item), ...needs.map((n) => ({ what: 'Needed for the return', text: `${n.text} It leaves ${lineNames(n.lines).replace(/^L/, 'l')} empty.` }))],
    toConfirm: r.toConfirm.map((c) => ({ statement: c.statement, question: c.question, ifWrong: c.ifWrong, lines: c.lines.flatMap((id) => lineOf(id) ?? []).map((l) => (l.form === '1040' ? l.line : `Schedule B ${l.line}`)) })),
    suggestions: r.suggestions.map((s) => ({ text: s.text, rule: s.rule, values: valuesOf(s.facts), publishedIn: publishedIn(s.citations) })),
    drafts: r.sources.filter((s) => s.status === 'draft').map(({ title, dated, url }) => ({ title, dated, url })),
    notCovered: r.notCovered,
  };
}
