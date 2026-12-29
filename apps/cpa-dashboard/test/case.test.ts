import { describe, expect, it } from 'vitest';
import { answerGroups, loaded, missingAnswers } from '../lib/answers.ts';
import { attentionOf, missingParts } from '@cpagent/findings/attention.ts';
import { demoCase, demoOverview } from '../lib/demo-data.ts';
import type { CaseFile } from '../lib/types.ts';

const NOW = new Date();
/** The made-up submitted return: a conflict, a hard box, an unread one, a waiting form and notes. */
function dana(): CaseFile {
  const { cases } = demoOverview();
  const file = cases.ok ? demoCase(cases.data.find((c) => c.status === 'submitted')!.id) : null;
  if (!file?.ok) throw new Error('no demo case');
  return structuredClone(file.data);
}
const kinds = (f: CaseFile) => attentionOf(f, NOW).map((a) => a.what);
const rows = (f: CaseFile) => {
  if (!f.facts.ok || !f.interview.ok || !f.documents.ok) throw new Error('demo');
  return answerGroups(f.interview.data.collected!, f.facts.data, f.interview.data.messages, loaded(f.documents.data)).flatMap((g) => g.rows);
};

describe('attentionOf', () => {
  it('lists everything, the decisions first', () => {
    const items = attentionOf(dana(), NOW);
    expect(items.map((i) => i.group)).toEqual([...items.map((i) => i.group)].sort((a, b) => ['decide', 'ask', 'check'].indexOf(a) - ['decide', 'ask', 'check'].indexOf(b)));
    expect(new Set(items.map((i) => i.what))).toEqual(new Set(['Form not accepted yet', 'Two different values', 'File not read', 'Left for you', 'Open question', 'Missing document', 'Flag', 'Corrected form', 'Hard to read', 'Box not read', 'Form not read', 'Form not used']));
  });

  it('names a box without a value once, and leads to it, when the client could not say either', () => {
    const file = dana();
    const left = attentionOf(file, NOW).filter((i) => i.fill === 'income.w2[0].employer_ein');
    expect(left).toMatchObject([{ what: 'Left for you', evidence: { type: 'document', itemId: expect.any(String) } }]);
    if (file.notes.ok) file.notes.data = [];
    expect(kinds(file)).toContain('Box without a value');
  });

  it('says what nobody answered or entered, but only once the interview is over', () => {
    const file = dana();
    if (!file.facts.ok || !file.identifiers.ok) throw new Error('demo');
    file.facts.data = file.facts.data.filter((f) => f.key !== 'address.zip' && f.key !== 'address.city');
    file.identifiers.data = file.identifiers.data.filter((i) => i.kind !== 'ssn');
    expect(attentionOf(file, NOW).find((i) => i.id === 'not-answered')).toMatchObject({ group: 'ask', what: '2 items without an answer', fill: 'address.city' });
    expect(attentionOf(file, NOW).find((i) => i.id === 'not-entered')).toMatchObject({ text: 'Taxpayer: Social Security number or ITIN.' });
    file.case.status = 'interviewing';
    expect(attentionOf(file, NOW).some((i) => i.id === 'not-entered')).toBe(false);
    expect(kinds(file)).not.toContain('2 items without an answer');
  });

  it('says that the answers could not be loaded, and not that nothing is on file', () => {
    const file = dana();
    file.facts = { ok: false, error: 'timeout' };
    const items = attentionOf(file, NOW);
    const conflict = items.find((i) => i.what === 'Two different values')!;
    expect(conflict.text).toContain('$58,420.00');
    expect(conflict.text).toContain('could not be loaded');
    expect(items.map((i) => i.text).join(' ')).not.toMatch(/nothing\.|nobody has given/);
    expect(items.some((i) => i.fill || i.what === 'Left for you')).toBe(false);
  });

  it('names a form that was turned down, also on a closed return', () => {
    const file = dana();
    const down = () => attentionOf(file, NOW).filter((i) => i.what === 'Form not used');
    expect(down()).toMatchObject([{ group: 'check', evidence: { formId: expect.any(String) } }]);
    expect(down()[0]!.text).toContain('1099-DIV from Lakeshore Fund');
    file.case.status = 'closed';
    expect(down()).toHaveLength(1);
  });

  it('is calm about a turned-down copy of an accepted form, and only of an equal one', () => {
    const file = dana();
    if (!file.documents.ok) throw new Error('demo');
    const w2 = loaded(file.documents.data).flatMap((d) => d.forms).find((f) => f.kind === 'w2')!;
    const doc = file.documents.data.find((d) => d.detail.ok && d.detail.data.forms.some((f) => f.decision === 'rejected'))!;
    if (!doc.detail.ok) throw new Error('demo');
    const copy = { ...structuredClone(w2), id: 'copy', decision: 'rejected' as const, flags: [] };
    doc.detail.data.forms = [copy];
    expect(attentionOf(file, NOW).find((i) => i.id === 'copy-not-used')).toMatchObject({ what: 'Copy not used', group: 'check' });
    copy.items.find((i) => i.field === 'wages')!.value = 1;
    expect(attentionOf(file, NOW).find((i) => i.id === 'copy-not-used')).toMatchObject({ what: 'Form not used' });
  });

  it('claims nothing about what is missing when it could not be loaded', () => {
    const file = dana();
    file.facts = { ok: false, error: 'timeout' };
    file.identifiers = { ok: false, error: 'timeout' };
    expect(attentionOf(file, NOW).filter((i) => i.id === 'not-answered' || i.id === 'not-entered')).toEqual([]);
    expect(missingParts(file)).toEqual(['the recorded answers', 'the private details']);
  });

  it('asks nothing about a file that was removed', () => {
    const file = dana();
    if (!file.documents.ok) throw new Error('demo');
    for (const d of file.documents.data) if (d.detail.ok) d.detail.data.status = 'rejected';
    expect(kinds(file)).not.toContain('Box not read');
  });

  it('no longer asks for a decision once the CPA has recorded a value after seeing both', () => {
    const file = dana();
    if (!file.facts.ok || !file.documents.ok) throw new Error('demo');
    const wages = file.facts.data.find((f) => f.key === 'income.w2[0].wages')!;
    wages.source = { type: 'cpa', note: 'Checked against the paper' };
    wages.createdAt = NOW.toISOString();
    expect(kinds(file)).not.toContain('Two different values');
    expect(attentionOf(file, NOW).find((i) => i.what === 'Settled by you')).toMatchObject({ group: 'check' });
    // Recorded before the form was accepted, it says nothing about the form.
    for (const d of file.documents.data) if (d.detail.ok) for (const f of d.detail.data.forms) f.acceptedAt = new Date(NOW.getTime() + 60_000).toISOString();
    expect(kinds(file)).toContain('Two different values');
  });

  it('shows both values of a conflict, and leads to the box', () => {
    const item = attentionOf(dana(), NOW).find((i) => i.what === 'Two different values')!;
    expect(item.text).toContain('$58,420.00');
    expect(item.text).toContain('$58,240.00');
    expect(item).toMatchObject({ fill: 'income.w2[0].wages', evidence: { type: 'document', itemId: expect.any(String) } });
  });

  it('drops an item left for the CPA once there is a value', () => {
    const file = dana();
    if (!file.facts.ok || !file.notes.ok) throw new Error('demo');
    expect(kinds(file)).toContain('Left for you');
    file.facts.data.push({ ...file.facts.data[0]!, id: 'new', key: 'income.w2[0].employer_ein', value: '12-3456789', source: { type: 'cpa', note: 'Called' } });
    expect(kinds(file)).not.toContain('Left for you');
    expect(kinds(file)).not.toContain('Box without a value');
  });

  it('says when the consent was withdrawn or ran out', () => {
    const file = dana();
    if (!file.consents.ok) throw new Error('demo');
    file.consents.data[0]!.expiresAt = '2020-01-01T00:00:00Z';
    expect(kinds(file)[0]).toBe('Consent ran out');
    file.consents.data[0]!.revokedAt = '2026-12-01T00:00:00Z';
    expect(kinds(file)[0]).toBe('Consent withdrawn');
  });

  it('asks for no decision on a closed return', () => {
    const file = dana();
    file.case.status = 'closed';
    expect(kinds(file)).not.toContain('Form not accepted yet');
  });

  it('never passes a failure off as an empty list', () => {
    const file = dana();
    expect(missingParts(file)).toEqual([]);
    file.notes = { ok: false, error: 'service_unavailable' };
    if (file.documents.ok) file.documents.data[0]!.detail = { ok: false, error: 'timeout' };
    expect(missingParts(file)).toEqual(['the notes from the interview', 'one or more tax forms']);
  });
});

describe('answerGroups', () => {
  it('leads each answer to its message, or to its box on the form', () => {
    const file = dana();
    const all = rows(file);
    const status = all.find((r) => r.key === 'filing.status')!;
    expect(status).toMatchObject({ value: 'Single', source: { kind: 'chat', evidence: { type: 'message' } } });
    const held = all.find((r) => r.key === 'income.w2[0].federal_withholding')!;
    expect(held).toMatchObject({ value: '$6,115.32', source: { kind: 'document', text: 'W-2 box 2, page 1', unsure: true } });
    const item = file.documents.ok ? loaded(file.documents.data).flatMap((d) => d.forms.flatMap((f) => f.items)).find((i) => i.field === 'federal_withholding')! : null;
    expect(held.source!.evidence).toMatchObject({ itemId: item!.id });
  });

  it('writes a name as the client\'s list does, and any other value as it is recorded', () => {
    const file = dana();
    if (!file.facts.ok || !file.interview.ok) throw new Error('demo');
    file.facts.data.find((f) => f.key === 'taxpayer.last_name')!.value = 'whitfield';
    file.facts.data.find((f) => f.key === 'address.city')!.value = 'Akron';
    const all = rows(file);
    expect(all.find((r) => r.key === 'taxpayer.last_name')!.value).toBe('Whitfield');
    expect(all.find((r) => r.key === 'address.city')!.value).toBe('Akron');
  });

  it('gives no link to a message that is not there, rather than a wrong one', () => {
    const file = dana();
    if (file.interview.ok) file.interview.data.messages = [];
    expect(rows(file).find((r) => r.key === 'filing.status')!.source).toMatchObject({ text: 'Said in the chat', evidence: null });
  });

  it('keeps what a value replaced, and shows what was left for the CPA', () => {
    const all = rows(dana());
    expect(all.find((r) => r.key === 'income.interest_count')).toMatchObject({ value: '1', earlier: [{ value: '0' }] });
    expect(all.find((r) => r.key === 'income.w2[0].employer_ein')).toMatchObject({ value: null, fact: null, source: null });
  });

  it('shows a recorded fact even if the client\'s list leaves it out', () => {
    const file = dana();
    if (!file.facts.ok || !file.interview.ok) throw new Error('demo');
    file.facts.data.push({ ...file.facts.data[0]!, id: 'spouse', key: 'spouse.first_name', value: 'Sam' });
    const groups = answerGroups(file.interview.data.collected!, file.facts.data, [], []);
    expect(groups.at(-1)).toMatchObject({ name: 'Also on file', rows: [{ label: 'Spouse first name', value: 'Sam' }] });
  });
});

it('offers only what nobody has given yet', () => {
  const file = dana();
  const keys = file.facts.ok ? missingAnswers(file.facts.data).map((m) => m.key) : [];
  expect(keys).toEqual(['income.w2[0].employer_ein']);
});
