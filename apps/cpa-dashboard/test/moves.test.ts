import { describe, expect, it } from 'vitest';
// The case service's own rules: the buttons must match them.
import { canTransition } from '../../../services/case/src/rules.ts';
import { movesFrom } from '../lib/moves.ts';
import type { CaseStatus } from '../lib/types.ts';

const ALL: CaseStatus[] = ['open', 'interviewing', 'submitted', 'in_review', 'closed'];
const cpa = { kind: 'user', subject: '', userId: '', tenantId: '', role: 'cpa' } as const;

describe('movesFrom', () => {
  it.each(ALL)('offers from %s only what the case service allows', (from) => {
    for (const m of movesFrom(from)) expect(canTransition(cpa, from, m.to)).toBe(true);
  });

  it('leaves out only starting the interview, which is the client\'s own step', () => {
    const missing = ALL.flatMap((from) => ALL.filter((to) => canTransition(cpa, from, to) && !movesFrom(from).some((m) => m.to === to)).map((to) => [from, to]));
    expect(missing).toEqual([['open', 'interviewing']]);
  });

  it('says that closing ends an interview that is still going on', () => {
    expect(movesFrom('interviewing').find((m) => m.final)!.means).toMatch(/interview ends/i);
  });

  it('marks closing as final, and explains every step', () => {
    for (const m of ALL.flatMap(movesFrom)) {
      expect(Boolean(m.final)).toBe(m.to === 'closed');
      expect(m.means).toMatch(/client/i);
    }
  });
});
