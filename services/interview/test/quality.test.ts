import { describe, expect, it } from 'vitest';
import { failedResponse, looksGarbled, triesToCallTools, writtenCalls } from '../src/quality.ts';

describe('looksGarbled', () => {
  it('catches leaked reasoning, tool syntax, ellipsis runs, hidden characters and glued sentences', () => {
    for (const t of [
      'We need to call finish_interview now.',
      'Please enter it. { "kind": "ssn", "subject": "taxpayer" }',
      'How … … … ... The',
      'Do you have any 109 A\u200bInt?',
      'User indicated they will enter SSN in secure field.',
      'Dayton.OH.45402.Do you have any dependents?',
      'Please provide the employer name (box c).What is the employer name?',
    ]) {
      expect(looksGarbled(t), t).toBe(true);
    }
  });

  it('accepts ordinary interview messages', () => {
    for (const t of [
      'Thanks! How many W-2 forms did you receive for 2026?',
      'Got it. What is the amount in box 1 (wages, tips, other compensation) on your W-2 from Acme Corp.?',
      'Please enter your Social Security number in the secure field that just appeared.',
      'Your CPA will review everything and contact you. Thank you!',
      'Is the EIN 12-3456789? Please check box b.',
    ]) {
      expect(looksGarbled(t), t).toBe(false);
    }
  });
});

describe('triesToCallTools', () => {
  it('spots tool calls written as text, and nothing else', () => {
    expect(triesToCallTools('{"key":"taxpayer.last_name","value":"Ellery"}What is your occupation?')).toBe(true);
    expect(triesToCallTools('{\n  "tool": "record_fact",\n  "arguments": {}}')).toBe(true);
    expect(triesToCallTools('record_fact({"key":"income.w2[0].wages"})')).toBe(true);
    expect(triesToCallTools('What is your street address?')).toBe(false);
    expect(triesToCallTools('Is the EIN 12-3456789? Please check box b.')).toBe(false);
  });
});

describe('writtenCalls', () => {
  // The texts are from saved evaluation failures (synthetic profiles).
  it('reads calls written as JSON and the reply after them', () => {
    expect(writtenCalls('{"key":"taxpayer.last_name","value":"Ellery"}{"key":"income.interest_count","value":0}What is your home street address?')).toEqual({
      calls: [
        { name: 'record_fact', args: { key: 'taxpayer.last_name', value: 'Ellery' } },
        { name: 'record_fact', args: { key: 'income.interest_count', value: '0' } },
      ],
      reply: 'What is your home street address?',
    });
    expect(writtenCalls('{"tool":"record_fact","arguments":{"key":"address.city","value":"Dayton"}}')).toEqual({ calls: [{ name: 'record_fact', args: { key: 'address.city', value: 'Dayton' } }], reply: null });
  });

  it('drops leftovers and imitated tool results instead of showing them', () => {
    expect(writtenCalls('{"key":"address.zip","value":"45402"}"}').reply).toBeNull();
    expect(writtenCalls('{"key":"address.zip","value":"45402"}Already recorded: address.zip.How many forms?').reply).toBeNull();
  });

  // Reproduces a saved model reply that asked a question and then made up the client's answer.
  it('ignores calls that come after a question or other text', () => {
    expect(writtenCalls('Did you make any estimated tax payments for 2026?{"key":"payments.estimated_any","value":"yes"}Did you make any estimated tax payments?')).toEqual({ calls: [], reply: null });
    expect(writtenCalls('{"key":"address.city","value":"Dayton"}What is your ZIP code?{"key":"address.zip","value":"45402"}')).toEqual({ calls: [{ name: 'record_fact', args: { key: 'address.city', value: 'Dayton' } }], reply: null });
  });

  it.each([
    'record_fact({"key":"address.zip","value":"45402"})record_fact({"key":"address.city","value":"Dayton"})What is your occupation?',
    '[{"key":"address.zip","value":"45402"}, {"key":"address.city","value":"Dayton"}] What is your occupation?',
    '```json\n{"key":"address.zip","value":"45402"}\n{"key":"address.city","value":"Dayton"}\n```\nWhat is your occupation?',
    '<tool_call>{"key":"address.zip","value":"45402"}</tool_call><tool_call>{"key":"address.city","value":"Dayton"}</tool_call> What is your occupation?',
  ])('leaves none of the wrapping in the reply: %s', (text) => {
    const r = writtenCalls(text);
    expect(r.calls).toHaveLength(2);
    expect(r.reply).toBe('What is your occupation?');
  });

  it('drops identical calls and keeps to the 20 a message may hold', () => {
    expect(writtenCalls('{"key":"address.zip","value":"45402"}'.repeat(30)).calls).toHaveLength(1);
    expect(writtenCalls(Array.from({ length: 30 }, (_, i) => `{"key":"income.w2[${i}].wages","value":"${i}"}`).join('')).calls).toHaveLength(20);
  });

  it('spots JSON with the fact key as its key, and never keeps it as a reply', () => {
    for (const t of ['{"address.city":"Dayton"}\nWould you like direct deposit?', '{"income.w2[0].wages":"52000"} Thanks.']) {
      expect(looksGarbled(t)).toBe(true);
      expect(triesToCallTools(t)).toBe(true);
    }
    expect(writtenCalls('{"key":"address.zip","value":"45402"}{"address.state":"OH"}What is next?')).toMatchObject({ reply: null, more: true });
  });

  it('says when there were more calls than one message may hold', () => {
    const text = `${Array.from({ length: 25 }, (_, i) => `{"key":"income.w2[${i}].wages","value":"${i}"}`).join('')}Thanks. What is your occupation?`;
    expect(writtenCalls(text)).toMatchObject({ reply: null, more: true });
  });

  it.each(['\\ What is next?', '\\\nWhat is next?', '\\nWhat is next?'])('drops a stray backslash before the reply: %j', (tail) => {
    // Reproduces a reply shown to the client as "\ How many 1099-DIV forms ...".
    expect(writtenCalls(`{"key":"income.interest_count","value":"0"}${tail}`).reply).toBe('What is next?');
  });

  it('reads a null argument as empty', () => {
    expect(writtenCalls('{"note":"Check this.","fact_key":null}').calls).toEqual([{ name: 'flag_for_cpa', args: { note: 'Check this.', fact_key: '' } }]);
  });

  it('does not take a question on its own for a note to the CPA', () => {
    expect(writtenCalls('{"question":"How many W-2 forms did you receive?"}').calls).toEqual([]);
  });

  it('finds nothing in plain text or in objects that are no tool call', () => {
    expect(writtenCalls('What is your ZIP code?').calls).toEqual([]);
    expect(writtenCalls('{"kind":"ssn"} {broken').calls).toEqual([]);
    expect(writtenCalls('{"tool":"delete_everything","arguments":{"key":"a","value":"b"}}').calls).toEqual([]);
  });
});

describe('failedResponse', () => {
  it('passes a clean reply, with or without facts written before it', () => {
    expect(failedResponse('What is your ZIP code?', 0)).toBe(false);
    expect(failedResponse('{"key":"address.city","value":"Dayton"}\nWhat is your ZIP code?', 0)).toBe(false);
    expect(failedResponse(null, 1)).toBe(false);
  });
  it('fails an empty or garbled response, and facts with no reply', () => {
    expect(failedResponse(' ', 0)).toBe(true);
    expect(failedResponse('{"key":"address.city","value":"Dayton"}', 0)).toBe(true);
    expect(failedResponse('What city?{"key":"address.city","value":"Dayton"}', 0)).toBe(true);
  });
});
