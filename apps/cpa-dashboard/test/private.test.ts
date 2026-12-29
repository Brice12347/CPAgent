import { describe, expect, it } from 'vitest';
import { attentionOf } from '@cpagent/findings/attention.ts';
import { demoCase, demoOverview } from '../lib/demo-data.ts';
import { entryProblem, privateRows } from '../lib/private.ts';
import type { CaseFile, Identifier } from '../lib/types.ts';

const on = (kind: Identifier['kind'], subject: string, id = `${kind}-${subject}`): Identifier => ({ id, caseId: 'c', kind, subject, placeholder: '', masked: '***', createdAt: '2027-01-01T00:00:00Z' });

describe('entryProblem', () => {
  it('lets a missing detail in, and a wrong one be replaced', () => {
    expect(entryProblem([], { kind: 'ssn', subject: 'taxpayer', replaces: null })).toBeNull();
    expect(entryProblem([], { kind: 'itin', subject: 'spouse', replaces: null })).toBeNull();
    expect(entryProblem([on('ssn', 'taxpayer', 'a')], { kind: 'ssn', subject: 'taxpayer', replaces: 'a' })).toBeNull();
  });
  it('replaces nothing that was not on the page', () => {
    expect(entryProblem([on('ssn', 'taxpayer', 'b')], { kind: 'ssn', subject: 'taxpayer', replaces: null })).toBe('identifier_changed');
    expect(entryProblem([on('itin', 'taxpayer', 'b')], { kind: 'ssn', subject: 'taxpayer', replaces: null })).toBe('identifier_changed');
    expect(entryProblem([on('ssn', 'taxpayer', 'b')], { kind: 'ssn', subject: 'taxpayer', replaces: 'a' })).toBe('identifier_changed');
    expect(entryProblem([on('ssn', 'spouse', 'a')], { kind: 'ssn', subject: 'taxpayer', replaces: 'a' })).toBe('identifier_changed');
  });
  it('lets an ITIN take the place of an SSN, and the other way round', () => {
    expect(entryProblem([on('ssn', 'taxpayer', 'a')], { kind: 'itin', subject: 'taxpayer', replaces: 'a' })).toBeNull();
    expect(entryProblem([on('itin', 'taxpayer', 'a')], { kind: 'ssn', subject: 'taxpayer', replaces: 'a' })).toBeNull();
  });
  it('takes only what a return can need', () => {
    expect(entryProblem([], { kind: 'ssn', subject: 'neighbour', replaces: null })).toBe('bad_request');
    expect(entryProblem([], { kind: 'bank_account', subject: 'taxpayer', replaces: null })).toBe('bad_request');
  });
});

describe('privateRows', () => {
  const names = (facts: Record<string, unknown>, have: Identifier[]) => privateRows(have, facts).map((r) => [r.key, r.detail !== null]);
  it('lists what is on file with what the contract says is missing', () => {
    expect(names({}, [on('itin', 'taxpayer', 'a')])).toEqual([['a', true], ['date_of_birth:taxpayer', false]]);
    expect(names({ 'refund.direct_deposit': true }, []).map(([k]) => k)).toEqual(['ssn:taxpayer', 'date_of_birth:taxpayer', 'bank_routing:refund', 'bank_account_type:refund', 'bank_account:refund']);
  });
  it('says nothing about missing ones when the answers could not be loaded', () => {
    expect(privateRows([on('ssn', 'taxpayer', 'a')], null).map((r) => r.key)).toEqual(['a']);
  });
});

it('leads from the attention list to the first missing detail', () => {
  const { cases } = demoOverview();
  const file = cases.ok ? demoCase(cases.data.find((c) => c.status === 'submitted')!.id) : null;
  if (!file?.ok) throw new Error('demo');
  const f: CaseFile = structuredClone(file.data);
  if (f.identifiers.ok) f.identifiers.data = f.identifiers.data.filter((i) => i.kind !== 'date_of_birth');
  expect(attentionOf(f, new Date()).find((i) => i.id === 'not-entered')).toMatchObject({ enter: 'date_of_birth:taxpayer' });
});
