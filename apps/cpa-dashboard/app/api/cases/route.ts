import { cases } from '@cpagent/contracts';
import { handlePost, relay } from '@cpagent/web-kit/api.ts';
import { callService } from '@cpagent/web-kit/services.ts';
import { demoOpenReturn } from '../../../lib/demo-data.ts';

/** Opens a tax return for a client who has joined. */
export async function POST(req: Request) {
  return handlePost(req, cases.CreateCaseRequest, async ({ body, demo }) => (demo ? demoOpenReturn(body) : relay(await callService('case', 'POST', '/cases', body))));
}
