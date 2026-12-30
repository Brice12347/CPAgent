import { expect, it } from 'vitest';
import { isUncertain, merged, sendProblem } from '../src/messages.ts';
import type { Message } from '../src/messages.ts';

const message = (id: string): Message => ({ id, caseId: 'c', from: 'client', text: id, sentAt: '2027-01-01T00:00:00Z' });
const ids = (list: Message[]) => list.map((m) => m.id);

it('keeps a message that was sent while the list was on its way, once', () => {
  expect(ids(merged([message('a'), message('mine')], [message('a'), message('b')]))).toEqual(['a', 'b', 'mine']);
  expect(ids(merged([message('a'), message('mine')], [message('a'), message('mine'), message('b')]))).toEqual(['a', 'mine', 'b']);
});

it('tells a message that was refused from one that may have gone in', () => {
  expect([isUncertain('timeout'), isUncertain('case_closed')]).toEqual([true, false]);
  expect(sendProblem('network')).toContain('will not arrive twice');
  expect(sendProblem('case_closed')).toContain('closed');
});
