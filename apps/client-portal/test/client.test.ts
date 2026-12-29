import { describe, expect, it } from 'vitest';
import { outcomeOf, waitForReply, withEarlyReads } from '../lib/client.ts';
import type { ApiResult } from '../lib/client.ts';
import type { InterviewState } from '../lib/types.ts';

const state = (messages: string[], replying = false): InterviewState => ({
  caseId: '00000000-0000-4000-8000-0000000000c1',
  // "client: ..." or "agent: ..."
  messages: messages.map((m, i) => ({ id: `00000000-0000-4000-8000-00000000000${i}`, role: m.startsWith('client') ? 'client' : 'agent', text: m.slice(m.indexOf(' ') + 1), createdAt: '2026-01-01T00:00:00.000Z' })),
  actions: [],
  progress: { remaining: 1, identifiersRemaining: 0 },
  replying,
});
const ok = (data: InterviewState): ApiResult<InterviewState> => ({ ok: true, status: 200, data });
const failed = (error: string): ApiResult<InterviewState> => ({ ok: false, status: 0, error });

/** Runs the wait against a list of answers, without real pauses. */
async function wait(answers: Array<ApiResult<InterviewState>>) {
  let reads = 0;
  let waited = 0;
  const seen: number[] = [];
  const result = await waitForReply(
    async () => answers[Math.min(reads++, answers.length - 1)]!,
    (s) => seen.push(s.messages.length),
    async (seconds) => void (waited += seconds),
  );
  return { result, reads, waited, seen };
}

describe('waitForReply', () => {
  it('shows each state until the turn is over', async () => {
    const done = state(['agent: Wages?', 'client: 500', 'agent: Thanks. ZIP?']);
    const r = await wait([ok(state(['agent: Wages?', 'client: 500'], true)), ok(state(['agent: Wages?', 'client: 500'], true)), ok(done)]);
    expect(r).toMatchObject({ result: done, reads: 3, waited: 15, seen: [2, 2, 3] });
  });

  it('rides out a dropped connection once it has read the interview', async () => {
    const done = state(['agent: Wages?', 'client: 500', 'agent: ZIP?']);
    expect((await wait([ok(state(['agent: Wages?'], true)), failed('network'), ok(done)])).result).toBe(done);
  });

  it('tries again when the first read fails, since the message may be saved', async () => {
    const done = state(['agent: Wages?', 'client: 500', 'agent: ZIP?']);
    expect((await wait([failed('network'), failed('service_unavailable'), ok(done)])).result).toBe(done);
  });

  it('gives up after half a minute when nothing can be read, and at once when the session ends', async () => {
    expect(await wait([failed('network')])).toMatchObject({ result: null, reads: 4, waited: 30 });
    expect((await wait([failed('unauthenticated')])).reads).toBe(1);
    expect((await wait([ok(state([], true)), failed('unauthenticated')])).reads).toBe(2);
  });

  it('stops after about five minutes with few reads', async () => {
    const r = await wait([ok(state(['client: 500'], true))]);
    expect(r).toMatchObject({ reads: 22, waited: 300 });
    expect(r.result?.replying).toBe(true);
  });
});

describe('withEarlyReads', () => {
  /** Runs a call that lasts `seconds`, on a clock the test controls. */
  async function during(seconds: number, read: () => Promise<ApiResult<InterviewState>>) {
    let now = 0;
    const times: number[] = [];
    const seen: InterviewState[] = [];
    let finish!: (value: string) => void;
    const call = new Promise<string>((resolve) => (finish = resolve));
    const result = await withEarlyReads(
      () => call,
      () => {
        times.push(now);
        return read();
      },
      (s) => seen.push(s),
      async (wait) => {
        now += wait;
        if (now < seconds) return;
        finish('done');
        await call;
        await Promise.resolve();
      },
    );
    return { result, times, seen };
  }

  it('reads soon after the start, then at least ten seconds apart, until the answer is back', async () => {
    const early = state(['agent: Wages?', 'client: 500'], true);
    const r = await during(60, async () => ok(early));
    expect(r.result).toBe('done');
    expect(r.times).toEqual([2, 12, 27, 47]);
    expect(r.seen).toHaveLength(4);
  });

  it('does not read at all for a quick answer', async () => {
    expect((await during(1, async () => ok(state([])))).times).toEqual([]);
  });

  it('drops a read that comes back after the answer, which is newer', async () => {
    const seen: InterviewState[] = [];
    let late!: (r: ApiResult<InterviewState>) => void;
    const reading = new Promise<ApiResult<InterviewState>>((resolve) => (late = resolve));
    let asked!: () => void;
    const started = new Promise<void>((resolve) => (asked = resolve));
    const result = await withEarlyReads(
      async () => {
        await started;
        return 'done';
      },
      () => {
        asked();
        return reading;
      },
      (s) => seen.push(s),
      async () => {},
    );
    late(ok(state(['agent: old'])));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(result).toBe('done');
    expect(seen).toEqual([]);
  });

  it('stops reading when the session ends', async () => {
    let reads = 0;
    const call = () => new Promise((resolve) => setTimeout(resolve, 20));
    await withEarlyReads(call, async () => (reads++, failed('unauthenticated')), () => {}, async () => {});
    expect(reads).toBe(1);
  });
});

describe('outcomeOf', () => {
  const before = ['agent: Wages?'];
  it.each([
    ['replied', [...before, 'client: 500', 'agent: ZIP?'], false],
    ['still_writing', [...before, 'client: 500'], true],
    ['no_reply', [...before, 'client: 500'], false],
    ['not_saved', before, false],
    // Another turn was running, so this message was refused.
    ['not_saved', [...before, 'client: other', 'agent: ZIP?'], false],
  ] as const)('%s', (outcome, messages, replying) => {
    expect(outcomeOf(1, state([...messages], replying), '500')).toBe(outcome);
  });

  it('does not mistake an older message with the same text for the new one', () => {
    expect(outcomeOf(2, state(['client: 500', 'agent: Wages?']), '500')).toBe('not_saved');
  });

  it('judges turns without a message by whether the agent said something new', () => {
    expect(outcomeOf(0, state(['agent: Hello']), null)).toBe('replied');
    expect(outcomeOf(1, state(['agent: Hello']), null)).toBe('no_reply');
    expect(outcomeOf(0, state([], true), null)).toBe('still_writing');
  });
});
