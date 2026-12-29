import { beforeAll, describe, expect, it } from 'vitest';
import type { llm } from '@cpagent/contracts';
import { createTestAuth, memoryAudit } from '@cpagent/service-kit/testing';
import { buildApp } from '../src/app.ts';
import type { LlmProvider } from '../src/provider.ts';

const TENANT = '00000000-0000-4000-8000-0000000000aa';
const CASE = '00000000-0000-4000-8000-0000000000c1';

let auth: Awaited<ReturnType<typeof createTestAuth>>;
let audit: ReturnType<typeof memoryAudit>;
let seen: llm.LlmMessage[] = [];
let reply = 'Thanks!';
let fail = false;

const provider: LlmProvider = {
  async complete({ messages }) {
    seen = messages;
    if (fail) throw new Error('down');
    return { content: reply, reasoning: null, toolCalls: [], model: 'test-model', usage: { promptTokens: 10, completionTokens: 2 } };
  },
};

let app: ReturnType<typeof buildApp>;
beforeAll(async () => {
  auth = await createTestAuth('llm-gateway');
  audit = memoryAudit();
  app = buildApp({ provider, audit, ...auth.deps });
});

const chat = async (messages: unknown[], as = 'interview') =>
  app.inject({
    method: 'POST',
    url: '/internal/chat',
    headers: await auth.asService(as),
    payload: { caseId: CASE, tenantId: TENANT, purpose: 'interview.turn', messages },
  });

describe('llm gateway', () => {
  it('accepts only the interview service', async () => {
    expect((await chat([{ role: 'user', content: 'hi' }], 'case')).statusCode).toBe(403);
  });

  it('redacts identifiers before the model sees them, and keeps placeholders', async () => {
    const res = await chat([
      { role: 'system', content: 'Rules. Taxpayer SSN is [SSN:taxpayer].' },
      { role: 'user', content: 'my ssn is 123-45-6789 and account 000123456789' },
      { role: 'assistant', content: null, tool_calls: [{ id: 't1', type: 'function', function: { name: 'record_fact', arguments: '{"note":"123456789"}' } }] },
      { role: 'tool', tool_call_id: 't1', content: 'ok' },
    ]);
    expect(res.statusCode).toBe(200);
    expect(res.json().redactions).toBe(3);
    const sent = JSON.stringify(seen);
    expect(sent).not.toMatch(/6789/);
    expect(sent).toContain('[SSN:taxpayer]');
    expect(sent).toContain('[REDACTED_IDENTIFIER]');
  });

  it('redacts identifiers typed with look-alike characters', async () => {
    await chat([{ role: 'user', content: 'ssn 123\u201145\u20116789, account 1234\u00a05678\u00a09012' }]);
    expect(JSON.stringify(seen)).not.toMatch(/6789|9012/);
  });

  it('redacts dates of birth', async () => {
    await chat([{ role: 'user', content: 'I was born on 03/14/1985' }]);
    expect(JSON.stringify(seen)).not.toContain('1985');
  });

  it('audits each call without its content', async () => {
    reply = 'Your wages were 52000.';
    await chat([{ role: 'user', content: 'I earned 52000 at Acme' }]);
    const event = audit.events.at(-1)!;
    expect(event).toMatchObject({ action: 'llm.completion', caseId: CASE, metadata: { model: 'test-model', promptTokens: 10 } });
    expect(JSON.stringify(event)).not.toContain('Acme');
    expect(JSON.stringify(event)).not.toContain('52000');
  });

  it('scrubs identifiers the model invents', async () => {
    reply = 'Is your SSN 987-65-4321?';
    const res = await chat([{ role: 'user', content: 'hello' }]);
    expect(res.json().message.content).not.toContain('4321');
  });

  it('reports a model failure as 502', async () => {
    fail = true;
    expect((await chat([{ role: 'user', content: 'hello' }])).statusCode).toBe(502);
    fail = false;
  });
});
