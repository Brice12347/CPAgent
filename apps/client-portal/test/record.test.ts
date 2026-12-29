import { describe, expect, it } from 'vitest';
import { nextPhrase, phrasesFor } from '../lib/activity.ts';
import { demoMask, isRoutingNumber } from '../lib/demo-data.ts';
import { groupAnswers, mergeSaved, savedRows } from '../lib/record.ts';
import type { SavedIdentifier } from '../lib/types.ts';

describe('groupAnswers', () => {
  it('groups answers in the order they come', () => {
    const groups = groupAnswers([
      { key: 'filing.status', group: 'About you', label: 'Filing status', value: 'Single' },
      { key: 'income.w2[0].wages', group: 'W-2 1', label: 'Wages', value: '$500.00' },
      { key: 'taxpayer.first_name', group: 'About you', label: 'First name', value: 'Dana' },
    ]);
    expect(groups.map((g) => [g.name, g.rows.map((r) => r.value)])).toEqual([
      ['About you', ['Single', 'Dana']],
      ['W-2 1', ['$500.00']],
    ]);
  });

  it('keeps a W-2 the same group when it is renamed, and gives a corrected answer a new id', () => {
    const wages = (group: string, value: string) => groupAnswers([{ key: 'income.w2[0].wages', group, label: 'Wages', value }])[0]!;
    expect(wages('W-2 from Acme', '$500.00').id).toBe(wages('W-2 1', '$500.00').id);
    expect(wages('W-2 1', '$600.00').rows[0]!.id).not.toBe(wages('W-2 1', '$500.00').rows[0]!.id);
  });
});

describe('private details on the sheet', () => {
  const saved = (kind: SavedIdentifier['kind'], subject: string, masked: string): SavedIdentifier => ({ kind, subject, label: kind, masked });

  it('lists each once, in order, with the one saved in this visit winning', () => {
    const rows = savedRows(
      mergeSaved([saved('bank_account', 'refund', '****1111'), saved('ssn', 'taxpayer', '***-**-1111')], [saved('itin', 'taxpayer', '***-**-2222'), saved('bank_routing', 'refund', '*****0021')]),
    );
    expect(rows.map((r) => [r.label, r.value])).toEqual([
      ['SSN or ITIN', '***-**-2222'],
      ['Routing number', '*****0021'],
      ['Account number', '****1111'],
    ]);
  });
});

describe('nextPhrase', () => {
  it('never repeats the phrase on screen', () => {
    for (const answered of [true, false]) {
      const phrases = phrasesFor(answered);
      let current = 'writing';
      for (let i = 0; i < 200; i++) {
        const next = nextPhrase(phrases, current);
        expect(next).not.toBe(current);
        expect(phrases).toContain(next);
        current = next;
      }
    }
  });

  it('speaks of an answer only when there was one', () => {
    expect(phrasesFor(false)).not.toContain('noting that down');
    expect(phrasesFor(true)).toContain('noting that down');
  });
});

describe('demo bank details', () => {
  it('accept only routing numbers with a valid check digit', () => {
    expect(['021000021', '011401533'].every(isRoutingNumber)).toBe(true);
    expect(['999999999', '123456789', '02100002'].some(isRoutingNumber)).toBe(false);
  });

  it('take checking or savings', () => {
    expect(demoMask('bank_account_type', 'savings')).toBe('Savings');
    expect(demoMask('bank_account_type', 'other')).toBeNull();
  });
});
