import type { cases, documents, vault } from '@cpagent/contracts';
import { describe, expect, it } from 'vitest';
import { attentionOf } from '../src/attention.ts';
import { labelOf, missingAnswers, valueText } from '../src/facts.ts';
import { privateRows } from '../src/private.ts';
import type { Findable } from '../src/types.ts';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const AT = '2027-01-10T00:00:00.000Z';
const LATER = '2027-01-11T00:00:00.000Z';
const fact = (key: string, value: cases.Fact['value'], over: Partial<cases.Fact> = {}): cases.Fact => ({ id: id(1), caseId: id(9), key, value, source: { type: 'answer', messageId: 'm' }, status: 'active', supersedes: null, recordedBy: { type: 'service', id: 'interview' }, createdAt: AT, ...over });
const detail = (kind: vault.IdentifierSummary['kind'], subject: string): vault.IdentifierSummary => ({ id: id(2), caseId: id(9), kind, subject, placeholder: '', masked: '***', createdAt: AT });
const wages: documents.DocumentItem = { id: id(5), field: 'wages', key: 'income.w2[0].wages', label: 'Wages', box: 'W-2 box 1', page: 1, value: 200, confidence: 0.98, flags: ['conflict'], status: 'conflict' };
const doc = (over: Partial<documents.DocumentForm> = {}): documents.DocumentDetail => ({ id: id(3), caseId: id(9), mediaType: 'application/pdf', sizeBytes: 1, status: 'confirmed', reason: null, createdAt: AT, updatedAt: AT, notRead: [], forms: [{ id: id(4), kind: 'w2', decision: 'accepted', flags: [], resembles: [], identifiersSeen: [], items: [wages], ...over }] });
const file = (over: Partial<Findable> = {}): Findable => ({ case: { status: 'closed' }, interview: { ok: true, data: { messages: [] } }, notes: { ok: true, data: [] }, facts: { ok: true, data: [] }, documents: { ok: true, data: [] }, identifiers: { ok: true, data: [] }, consents: { ok: true, data: [] }, ...over });
const found = (over: Partial<Findable>) => attentionOf(file(over), new Date(LATER)).map((a) => [a.group, a.what]);
const withDoc = (d: documents.DocumentDetail): Partial<Findable> => ({ documents: { ok: true, data: [{ doc: d, detail: { ok: true, data: d } }] } });

describe('what needs the CPA', () => {
  it('is a decision while a form and an answer differ, and no longer once the CPA has recorded one', () => {
    const answer = (over: Partial<cases.Fact>, acceptedAt?: string) => ({ ...withDoc(doc(acceptedAt ? { acceptedAt } : {})), facts: { ok: true as const, data: [fact('income.w2[0].wages', 100, over)] } });
    expect(found(answer({}))).toEqual([['decide', 'Two different values']]);
    const byCpa = { source: { type: 'cpa' as const, note: 'Paper' }, createdAt: LATER };
    expect(found(answer(byCpa, AT))).toEqual([['check', 'Settled by you']]);
    // The form was read before and accepted after: the CPA had not decided between the two.
    expect(found(answer(byCpa, '2027-01-12T00:00:00.000Z'))).toEqual([['decide', 'Two different values']]);
    expect(found(answer(byCpa))).toEqual([['decide', 'Two different values']]);
  });

  it('says when an answer stands beside a box that could not be read', () => {
    const smudged = doc({ items: [{ ...wages, value: null, confidence: null, flags: ['no_value'], status: 'missing' }] });
    const answer = (source: cases.FactSource) => found({ ...withDoc(smudged), facts: { ok: true, data: [fact('income.w2[0].wages', 100, { source })] } });
    expect(answer({ type: 'answer', messageId: 'm' })).toEqual([['check', 'Not compared with the paper']]);
    expect(answer({ type: 'cpa', note: 'Paper' })).toEqual([]);
  });

  it('is every form nobody has decided on, but not on a return that is closed', () => {
    const waiting = withDoc({ ...doc({ decision: null }), status: 'needs_review' });
    expect(found({ ...waiting, case: { status: 'interviewing' } })).toEqual([['decide', 'Form not accepted yet']]);
    expect(found(waiting)).toEqual([]);
  });

  it('includes what nobody was asked, once the interview is over', () => {
    expect(found({ case: { status: 'submitted' } }).map(([, what]) => what)).toEqual([expect.stringMatching(/items without an answer/), 'Private details not entered']);
    expect(found({ case: { status: 'interviewing' } })).toEqual([]);
  });
});

describe('names and values', () => {
  it('are written for a person', () => {
    expect(labelOf('income.w2[1].wages')).toMatch(/\(item 2\)$/);
    expect([valueText('income.w2[0].wages', 1234.5), valueText('dependents.any', false), valueText('filing.status', 'head_of_household')]).toEqual(['$1,234.50', 'No', 'Head of household']);
    expect(missingAnswers([fact('filing.status', 'single')]).map((m) => m.key)).not.toContain('filing.status');
  });

  it('take an ITIN for the taxpayer number a return needs', () => {
    expect(privateRows([detail('itin', 'taxpayer')], {}).map((r) => [r.name, r.detail !== null])).toEqual([['Taxpayer: ITIN', true], ['Taxpayer: Date of birth', false]]);
    expect(privateRows([], {})[0]!.name).toBe('Taxpayer: Social Security number or ITIN');
  });
});
