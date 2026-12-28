import { describe, expect, it } from 'vitest';
import { looksGarbled, triesToCallTools } from '../src/quality.ts';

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
