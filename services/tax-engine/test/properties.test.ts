import { describe, expect, it } from 'vitest';
import type { tax } from '@cpagent/contracts';
import { computeReturn } from '../src/return.ts';
import { YEAR_2026 } from '../src/years/2026.ts';
import { client, compute, factsOf, line, type Answers } from './helpers.ts';

/** Repeatable random numbers (mulberry32), so a failure can be run again from its number. */
function random(seed: number) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (max: number) => Math.floor(next() * max);
  return { next, int, pick: <T>(xs: readonly T[]) => xs[int(xs.length)]!, cents: (max: number) => int(max * 100) / 100, list: <T>(max: number, make: () => T) => Array.from({ length: int(max + 1) }, make) };
}
type Random = ReturnType<typeof random>;

const STATUSES = ['single', 'married_filing_jointly', 'married_filing_separately', 'head_of_household', 'qualifying_surviving_spouse'];

function someone(r: Random, statuses = STATUSES): Answers {
  const size = r.pick([20_000, 80_000, 180_000, 700_000]);
  return client(r.pick(statuses), {
    w2: r.list(4, () => [r.cents(size), r.cents(size / 4)]),
    interest: r.list(4, () => r.cents(r.pick([500, 3_000, 40_000]))),
    dividends: r.list(4, () => {
      const ordinary = r.cents(r.pick([500, 3_000, 400_000]));
      return [ordinary, Math.floor(ordinary * 100 * r.next()) / 100];
    }),
  });
}
/** Leaves out or spoils a few answers. */
function spoiled(r: Random, answers: Answers): Answers {
  const out = { ...answers };
  for (const key of r.list(3, () => r.pick(Object.keys(answers)))) {
    if (r.next() < 0.5) delete out[key];
    else out[key] = r.pick([true, 'unknown', -1, null, 3, 'TX']);
  }
  return out;
}
/** Without the noise of adding decimals: 0.1 + 0.2 is not an amount of money. */
const add = (a: number, b: number) => Math.round((a + b) * 100) / 100;
const RUNS = 1_500;
const each = (check: (r: Random, seed: number) => void) => {
  for (let seed = 1; seed <= RUNS; seed++) check(random(seed), seed);
};

const ADDITIONS: Record<string, string[]> = {
  '1z': ['1a', '1b', '1c', '1d', '1e', '1f', '1g', '1h'], '9': ['1z', '2b', '3b', '4b', '5b', '6b', '7a', '8'], '14': ['12e', '12f', '13a', '13b'],
  '18': ['16', '17'], '21': ['19', '20'], '24a': ['22', '23'], '24c': ['24a', '24b'], '25d': ['25a', '25b', '25c'],
  '32a': ['27a', '28', '29', '30', '31'], '33': ['25d', '26', '32c'],
};

describe('for random clients', () => {
  it('adds up, on every line that has a value', () => {
    each((r, seed) => {
      const result = compute(spoiled(r, someone(r)));
      const v = (id: string) => line(result, id).value;
      for (const [total, parts] of Object.entries(ADDITIONS)) {
        const values = parts.map(v);
        const expected = values.includes(null) ? null : (values as number[]).reduce((a, b) => a + b, 0);
        expect(v(total), `line ${total}, seed ${seed}`).toBe(expected);
      }
      if (v('34') !== null && v('37') !== null) {
        expect(v('33')! + v('37')!, `seed ${seed}`).toBe(v('24c')! + v('34')! + (v('38') ?? 0));
        expect(Math.min(v('34')!, v('37')!), `seed ${seed}`).toBe(0);
        expect(v('35a')! + v('36')! + (v('38') ?? 0), `seed ${seed}`).toBe(v('34'));
      }
      expect(v('15') ?? 0).toBeLessThanOrEqual(v('11b') ?? Infinity);
    });
  });

  it('never has a value on a line that uses one without, and always says what is needed', () => {
    each((r, seed) => {
      const result = compute(spoiled(r, someone(r)));
      const byId = new Map(result.lines.map((l) => [l.id, l]));
      const explained = (l: tax.TaxLine) => l.payers !== undefined || l.needs.length > 0;
      for (const l of result.lines) {
        const without = l.lines.filter((id) => byId.get(id)!.value === null);
        if (l.value === null) {
          expect(l.reason && explained(l), `${l.id}, seed ${seed}`).toBeTruthy();
          expect(l.assumptions.length + l.restsOn.length).toBe(0);
        } else {
          expect(without, `${l.id}, seed ${seed}`).toEqual([]);
          expect(l.reason).toBeNull();
          expect(l.needs).toEqual([]);
          expect(l.rule).toBeTruthy();
          // Every number leads back to a fact, to another line, or to a stated assumption.
          expect(l.facts.length + l.lines.length + l.assumptions.length, `${l.id}, seed ${seed}`).toBeGreaterThan(0);
        }
      }
      expect(result.status).toBe(byId.get('1040.34')!.value === null || byId.get('1040.37')!.value === null ? 'incomplete' : 'to_confirm');
    });
  });

  it('gives the same return for the same facts in any order', () => {
    each((r, seed) => {
      const facts = factsOf(spoiled(r, someone(r)));
      const shuffled = facts.map((f) => [r.next(), f] as const).sort(([a], [b]) => a - b).map(([, f]) => f);
      expect(computeReturn(YEAR_2026, { facts: shuffled, forms: [] }), `seed ${seed}`).toEqual(computeReturn(YEAR_2026, { facts, forms: [] }));
    });
  });

  it('never asks for more, or refunds less, when more tax was withheld', () => {
    let compared = 0;
    each((r, seed) => {
      const answers = { ...someone(r, STATUSES.slice(0, 2)), 'income.w2_count': 1, 'income.w2[0].wages': r.cents(190_000), 'income.w2[0].federal_withholding': r.cents(30_000) };
      for (const k of Object.keys(answers)) if (/^income\.w2\[[1-9]/.test(k)) delete (answers as Answers)[k];
      const before = compute(answers);
      const after = compute({ ...answers, 'income.w2[0].federal_withholding': add(answers['income.w2[0].federal_withholding'], r.cents(20_000)) });
      const v = (x: tax.ComputedReturn, id: string) => line(x, id).value;
      expect(v(after, '24c'), `seed ${seed}`).toBe(v(before, '24c'));
      expect(after.status, `seed ${seed}`).toBe(before.status);
      if (before.status === 'incomplete') return;
      compared++;
      expect(v(after, '37')!, `seed ${seed}`).toBeLessThanOrEqual(v(before, '37')!);
      expect(v(after, '34')!, `seed ${seed}`).toBeGreaterThanOrEqual(v(before, '34')!);
    });
    expect(compared).toBeGreaterThan(RUNS / 4);
  });

  it('never taxes more wages less', () => {
    each((r, seed) => {
      const answers = someone(r, STATUSES.slice(0, 2));
      const more = { ...answers, 'income.w2_count': 1, 'income.w2[0].wages': r.cents(300_000), 'income.w2[0].federal_withholding': 0 };
      for (const k of Object.keys(more)) if (/^income\.w2\[[1-9]/.test(k)) delete (more as Answers)[k];
      const tax16 = (wages: number) => line(compute({ ...more, 'income.w2[0].wages': wages }), '16').value!;
      expect(tax16(add(more['income.w2[0].wages'], r.cents(5_000))), `seed ${seed}`).toBeGreaterThanOrEqual(tax16(more['income.w2[0].wages']));
    });
  });
});
