import { interview } from '@cpagent/contracts';
import { caseIdFrom, handlePost, json, relay } from '../../../../../../lib/api.ts';
import { demoLooksLikeIdentifier, demoMessageReply } from '../../../../../../lib/demo-data.ts';
import { callService } from '../../../../../../lib/services.ts';

/** Sends the client's reply and returns the interview after the agent's turn. */
export async function POST(req: Request, { params }: { params: Promise<{ caseId: string }> }) {
  const caseId = await caseIdFrom(params);
  if (!caseId) return json(404, { error: 'not_found' });
  return handlePost(req, interview.SendMessageRequest, async ({ body, demo }) => {
    if (demo) {
      if (demoLooksLikeIdentifier(body.text)) return json(400, { error: 'identifier_in_message' });
      return json(200, demoMessageReply(body.text));
    }
    return relay(await callService('interview', 'POST', `/cases/${caseId}/interview/messages`, body));
  });
}
