import { describe, expect, it } from 'vitest';
import { alikeOf, decisionFor, questionIn } from '../src/forms.ts';
import type { TaxForm } from '../src/forms.ts';

const likes = [{ ref: 'a', place: 'income.w2[0]' }, { ref: 'twin', place: null }];

describe('decisionFor', () => {
  it('names everything that was shown when the form is separate', () => {
    expect(decisionFor({ id: 'f' }, ['x'], { separate: true }, likes)).toEqual({ id: 'f', decision: 'accept', drop: ['x'], separateFrom: ['a', 'twin'] });
  });
  it('names the one it is the same as, and turns down a copy within the file', () => {
    expect(decisionFor({ id: 'f' }, [], { same: 'a' }, likes)).toMatchObject({ decision: 'accept', sameAs: 'a' });
    expect(decisionFor({ id: 'f' }, [], { same: 'twin' }, likes)).toEqual({ id: 'f', decision: 'reject', drop: [] });
  });
});

it('reads a question only from the refusals that ask one', () => {
  expect(questionIn('possible_duplicate', { resembles: likes })).toEqual(likes);
  expect(questionIn('case_changed', { resembles: likes })).toBeNull();
});

it('says when a look-alike cannot be described', () => {
  expect(alikeOf(likes[0]!, [], [] as TaxForm[])).toMatchObject({ known: false });
  expect(alikeOf(likes[0]!, [{ key: 'income.w2[0].wages', group: 'W-2 from Acme', label: 'Wages', value: '$1.00' }], [])).toMatchObject({ known: true, title: 'W-2 from Acme', rows: [{ label: 'Wages', value: '$1.00' }] });
});
