import { z } from 'zod';
import { caseIdFrom, handlePost, json, relay } from '../../../../../../lib/api.ts';
import { demoConfirmed } from '../../../../../../lib/demo-documents.ts';
import { callService } from '../../../../../../lib/services.ts';

/** Tells the interview that the client is done with a tax form, and whether anything went into the answers. It carries nothing else about it. */
export async function POST(req: Request, { params }: { params: Promise<{ caseId: string }> }) {
  const caseId = await caseIdFrom(params);
  if (!caseId) return json(404, { error: 'not_found' });
  return handlePost(req, z.strictObject({ accepted: z.boolean() }), async ({ body, demo }) =>
    demo ? json(200, await demoConfirmed(caseId, body.accepted)) : relay(await callService('interview', 'POST', `/cases/${caseId}/interview/document-confirmed`, body)),
  );
}
