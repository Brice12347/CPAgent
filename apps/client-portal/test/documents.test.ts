import { describe, expect, it } from 'vitest';
import {
  MAX_BYTES,
  alikeOf,
  boxName,
  decisionFor,
  documentTitle,
  failureOf,
  fileProblem,
  formNotes,
  isAsked,
  itemNote,
  nameProblem,
  nextLook,
  notReadText,
  problemText,
  questionIn,
  statusText,
  stripOf,
} from '../lib/documents.ts';
import type { TaxDocument, TaxForm, TaxItem } from '../lib/documents.ts';

const doc = (over: Partial<TaxDocument> = {}): TaxDocument => ({ id: 'd1', caseId: 'c', mediaType: 'image/jpeg', sizeBytes: 1, status: 'needs_review', reason: null, createdAt: '2026-02-03T20:15:00.000Z', updatedAt: '', ...over });
const item = (over: Partial<TaxItem> = {}): TaxItem => ({ id: 'i1', field: 'wages', key: null, label: 'Wages', box: 'W-2 box 1', page: 1, value: 40000, confidence: 0.99, flags: [], status: 'open', ...over });
const form = (over: Partial<TaxForm> = {}): TaxForm => ({ id: 'f1', kind: 'w2', decision: null, flags: [], resembles: [], identifiersSeen: [], items: [item({ id: 'n', field: 'employer_name', value: 'Acme' }), item()], ...over });

describe('files before they are sent', () => {
  it('refuses other types, empty files and files over the limit', () => {
    expect(fileProblem({ type: 'image/heic', size: 5 })).toBe('unsupported_file');
    expect(fileProblem({ type: '', size: 5 })).toBe('unsupported_file');
    expect(fileProblem({ type: 'image/png', size: 0 })).toBe('file_required');
    expect(fileProblem({ type: 'application/pdf', size: MAX_BYTES })).toBeNull();
    expect(fileProblem({ type: 'application/pdf', size: MAX_BYTES + 1 })).toBe('file_too_large');
  });
});

describe('wording', () => {
  it('has words for every refusal of the documents service, and never shows a code', () => {
    const codes = ['consent_required', 'too_many_documents', 'duplicate_document', 'unsupported_file', 'case_locked', 'case_closed', 'case_changed', 'name_required', 'nothing_to_accept', 'wrong_tax_year', 'too_many_forms', 'already_recorded', 'document_in_use', 'not_in_review', 'unauthenticated', 'network'];
    const words = codes.map(problemText);
    expect(new Set(words).size).toBe(codes.length);
    for (const text of [...words, problemText('something_new'), problemText('service_unavailable')]) expect(text).not.toMatch(/_|[!]/);
  });

  it('offers another try only when that can help', () => {
    expect(failureOf('read_failed').retry).toBe(true);
    expect(failureOf('service_unavailable').retry).toBe(true);
    for (const reason of ['no_known_form', 'file_missing', 'identifier_found', 'consent_required']) expect(failureOf(reason).retry).toBe(false);
  });

  it('names a file by what is on it, and never asks for its own name', () => {
    expect(documentTitle(doc())).toMatch(/^Photo added Feb 3/);
    const detail = { ...doc(), forms: [form(), form({ id: 'f2' })], notRead: [] };
    expect(documentTitle(doc(), detail)).toBe('W-2 from Acme, and 1 more');
  });

  it('writes boxes as they are on the paper', () => {
    expect(['W-2 box 1', 'W-2 box c', '1099-INT payer', '1099-DIV box 1a'].map(boxName)).toEqual(['Box 1', 'Box c', 'Payer', 'Box 1a']);
    expect(notReadText({ form: '1099-NEC', box: null, page: 1, amount: null })).toBe('1099-NEC');
    expect(notReadText({ form: '1099-INT', box: 'box 3', page: 1, amount: 700 })).toBe('1099-INT, box 3: $700.00');
    expect(notReadText({ form: 'W-2', box: 'SomethingNew', page: 1, amount: null })).toBe('W-2, something new');
  });

  it('marks what is hard to read or missing, and says what leaving a line out means', () => {
    const open = { decision: null, flags: [] };
    expect(itemNote(item(), open, false)).toBeNull();
    expect(itemNote(item({ flags: ['low_confidence'] }), open, false)).toMatchObject({ look: true });
    expect(itemNote(item({ flags: ['low_confidence'] }), open, true)).toMatchObject({ look: false, text: expect.stringContaining('Left out') });
    expect(itemNote(item({ value: null, flags: ['no_value'] }), open, false)!.text).toContain('Could not be read');
    expect(itemNote(item({ status: 'conflict' }), { decision: 'accepted', flags: [] }, false)!.text).toContain('Your CPA');
  });

  it('says that a form of another year cannot be used', () => {
    expect(formNotes(form({ flags: ['wrong_tax_year'] }), 2026)[0]).toContain('2026');
    // The look-alike flags are a question of their own.
    expect(formNotes(form({ flags: ['possible_duplicate', 'unclear_match'] }), 2026)).toEqual([]);
  });
});

describe('the line above the message box', () => {
  it('puts what waits for the client first', () => {
    const reading = doc({ id: 'a', status: 'reading' });
    const failed = doc({ id: 'b', status: 'failed', reason: 'read_failed' });
    expect(stripOf([reading, doc(), failed], 1)).toMatchObject({ waiting: true, text: 'A tax form is ready to check' });
    expect(stripOf([doc(), doc({ id: 'x' })], 0)!.text).toBe('2 files are ready to check');
    expect(stripOf([reading], 1)).toMatchObject({ waiting: false, text: 'Sending your file' });
    expect(stripOf([reading, failed], 0)).toMatchObject({ waiting: true });
    expect(stripOf([reading, failed], 0, 0, new Set(['b']))!.text).toBe('Reading your file');
  });

  it('keeps saying that a file was not added', () => {
    expect(stripOf([], 0, 1)).toEqual({ text: 'A file was not added', waiting: true, action: 'See why' });
    expect(stripOf([doc({ status: 'reading' })], 1, 2)!.text).toBe('2 files were not added');
    // What is ready does not hide it.
    expect(stripOf([doc()], 0, 1)).toMatchObject({ text: 'A tax form is ready to check. A file was not added.', action: 'Show' });
  });

  it('is silent about finished and removed files', () => {
    expect(stripOf([doc({ status: 'confirmed' }), doc({ id: 'r', status: 'rejected', reason: 'wrong_document' })], 0)).toBeNull();
  });
});

describe('after the interview is submitted', () => {
  it('leaves waiting forms to the CPA, and promises no more questions', () => {
    expect(statusText(doc(), true)).toBe('Your CPA will look at it');
    expect(statusText(doc({ status: 'confirmed' }), true)).toBe('Done');
    const closed = { decision: null, flags: [] };
    expect(itemNote(item({ value: null, flags: ['no_value'] }), closed, false, true)!.text).toBe('Could not be read. Your CPA will see that.');
    expect(itemNote(item({ flags: ['low_confidence'] }), closed, false, true)).toEqual({ text: 'Hard to read. Your CPA will see that.', look: false });
  });
});

describe('what happens to a box that is missing or left out', () => {
  it('says the CPA will see it on a form beyond the number the client gave, where nothing is asked', () => {
    const extra = { decision: null, flags: ['more_forms_than_answered' as const] };
    expect(itemNote(item({ value: null, flags: ['no_value'] }), extra, false)!.text).toBe('Could not be read. Your CPA will see that.');
    expect(itemNote(item(), extra, true)!.text).toBe('Left out. Your CPA will see that.');
    expect(itemNote(item(), { decision: null, flags: [] }, true)!.text).toBe('Left out. CPAgent will ask you for it.');
  });

  it('does not promise a question about a name, because the form cannot go in without one', () => {
    expect(itemNote(item({ field: 'payer', value: null, flags: ['no_value'] }), { decision: null, flags: [] }, false)!.text).toBe('Could not be read');
  });
});

describe('a form without a name', () => {
  const nameless = form({ items: [item({ id: 'n', field: 'employer_name', value: null, flags: ['no_value'] }), item({ id: 'e', field: 'employer_ein', value: '11-1111111' }), item()] });

  it('says before the client tries that it cannot be used, and what to do', () => {
    expect(nameProblem(nameless, [], null, [], [])).toMatch(/name could not be read.*clearer photo.*chat/);
    expect(nameProblem(nameless, [], { separate: true }, [], [])).not.toBeNull();
    expect(nameProblem(form({ kind: '1099_int', items: [item({ field: 'payer', value: null })] }), [], null, [], [])).toContain('payer');
  });

  it('asks to keep a name the client left out', () => {
    expect(nameProblem(form(), ['n'], null, [], [])).toContain('Keep that line');
    expect(nameProblem(form(), [], null, [], [])).toBeNull();
  });

  it('is fine when the answers have the name already', () => {
    const likes = [{ ref: 'r', place: 'income.w2[0]' }];
    expect(nameProblem(nameless, [], { same: 'r' }, likes, [])).toBeNull();
    const known = [{ key: 'income.w2[0].employer_name', group: 'W-2 from Acme', label: 'Employer', value: 'Acme' }, { key: 'income.w2[0].employer_ein', group: 'W-2 from Acme', label: 'Employer ID (EIN)', value: '11-1111111' }];
    expect(nameProblem(nameless, [], null, [], known)).toBeNull();
    expect(nameProblem(nameless, ['e'], null, [], known)).not.toBeNull();
  });
});

describe('looking while a file is read', () => {
  it('thins out and ends', () => {
    const waits = [];
    for (let i = 0; nextLook(i) !== null; i++) waits.push(nextLook(i)!);
    expect(waits.slice(0, 4)).toEqual([2, 3, 5, 8]);
    expect(waits.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(600);
    expect(waits.length).toBeLessThan(30);
  });
});

describe('the question about a look-alike', () => {
  const likes = [{ ref: 'income.w2[0]#abc', place: 'income.w2[0]' }, { ref: 'twin', place: null }];
  const collected = [
    { key: 'income.w2[0].employer_name', group: 'W-2 from Acme', label: 'Employer', value: 'Acme' },
    { key: 'income.w2[0].wages', group: 'W-2 from Acme', label: 'Wages', value: '$40,000.00' },
    { key: 'income.w2[1].wages', group: 'W-2 from Beta', label: 'Wages', value: '$9.00' },
  ];

  it('is asked only about an undecided form', () => {
    expect(isAsked(form({ flags: ['possible_duplicate'] }))).toBe(true);
    expect(isAsked(form({ flags: ['unclear_match'], decision: 'accepted' }))).toBe(false);
    expect(isAsked(form({ flags: ['corrected_form'] }))).toBe(false);
  });

  it('describes it with the client own answers, or with the other form of the file', () => {
    expect(alikeOf(likes[0]!, collected, [])).toMatchObject({ title: 'W-2 from Acme', rows: [{ label: 'Wages', value: '$40,000.00' }], sameFile: false });
    expect(alikeOf(likes[1]!, collected, [form({ id: 'twin' })])).toMatchObject({ title: 'W-2 from Acme, also in this file', rows: [{ label: 'Wages', value: '$40,000.00' }], sameFile: true });
    // Never a key, also when the answers have changed meanwhile.
    expect(alikeOf({ ref: 'x', place: 'income.w2[7]' }, collected, []).title).toBe('A form already in your answers');
  });

  it('describes a form accepted a moment ago from the form itself, when the answers do not have it yet', () => {
    const twin = form({ id: 'twin', decision: 'accepted', items: [item({ id: 'n', field: 'employer_name', value: 'Acme', key: 'income.w2[3].employer_name' }), item({ key: 'income.w2[3].wages' })] });
    for (const like of [{ ref: 'twin', place: 'income.w2[3]' }, { ref: 'other-ref', place: 'income.w2[3]' }]) {
      expect(alikeOf(like, collected, [twin])).toMatchObject({ title: 'W-2 from Acme', rows: [{ label: 'Wages', value: '$40,000.00' }], known: true, sameFile: false });
    }
  });

  it('says so when there is nothing to show', () => {
    expect(alikeOf({ ref: 'x', place: 'income.w2[7]' }, collected, []).known).toBe(false);
    expect(alikeOf({ ref: 'gone', place: null }, collected, []).known).toBe(false);
    expect(alikeOf(likes[0]!, collected, []).known).toBe(true);
  });

  it('answers with exactly what was shown', () => {
    expect(decisionFor(form(), ['i1'], { separate: true }, likes)).toEqual({ id: 'f1', decision: 'accept', drop: ['i1'], separateFrom: ['income.w2[0]#abc', 'twin'] });
    expect(decisionFor(form(), [], { same: 'income.w2[0]#abc' }, likes)).toEqual({ id: 'f1', decision: 'accept', drop: [], sameAs: 'income.w2[0]#abc' });
    expect(decisionFor(form(), [], null, [])).toEqual({ id: 'f1', decision: 'accept', drop: [] });
  });

  it('does not use a copy of a form in the same file', () => {
    expect(decisionFor(form(), ['i1'], { same: 'twin' }, likes)).toEqual({ id: 'f1', decision: 'reject', drop: [] });
  });

  it('reads the new list from a refusal, and nothing from other refusals', () => {
    expect(questionIn('possible_duplicate', { resembles: likes })).toEqual(likes);
    expect(questionIn('case_changed', { resembles: likes })).toBeNull();
    expect(questionIn('unclear_match', null)).toBeNull();
  });
});
