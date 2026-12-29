import { cases, interview } from '@cpagent/contracts';
import { handlePost, idFrom, json, relay } from '@cpagent/web-kit/api.ts';
import { callService } from '@cpagent/web-kit/services.ts';
import { z } from 'zod';
import { demoRecord } from '../../../../../lib/demo-data.ts';

const Body = z.strictObject({
  key: cases.FactKey,
  /** As typed. It is checked and turned into the item's type here. */
  value: z.string().max(200),
  note: z.string().trim().min(1).max(500),
  supersedes: z.uuid().optional(),
});

/** Records a value as the CPA. The one it replaces stays in the history. */
export async function POST(req: Request, { params }: { params: Promise<{ caseId: string }> }) {
  const id = await idFrom(params, 'caseId');
  if (!id) return json(404, { error: 'case_not_found' });
  return handlePost(req, Body, async ({ body, demo }) => {
    const def = interview.definitionFor(body.key);
    const value = def ? interview.parseFactValue(def, body.value) : null;
    if (!value?.ok) return json(400, { error: 'invalid_value' });
    const fact: cases.RecordFactRequest = { key: body.key, value: value.value, source: { type: 'cpa', note: body.note }, ...(body.supersedes ? { supersedes: body.supersedes } : {}) };
    return demo ? demoRecord(id, fact) : relay(await callService('case', 'POST', `/cases/${id}/facts`, fact));
  });
}
