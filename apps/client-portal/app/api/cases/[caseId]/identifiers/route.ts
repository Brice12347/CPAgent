import { interview, vault } from '@cpagent/contracts';
import { caseIdFrom, handlePost, json, relay } from '../../../../../lib/api.ts';
import { demoMask, demoStateAfterSave } from '../../../../../lib/demo-data.ts';
import { callService, errorCode } from '../../../../../lib/services.ts';
import type { IdentifierSavedResponse } from '../../../../../lib/types.ts';

/**
 * Saves an identifier entered as a private detail: first in the vault, which encrypts it and returns only a
 * masked form, then tells the interview that it was saved (with the kind and subject, never the value).
 */
export async function POST(req: Request, { params }: { params: Promise<{ caseId: string }> }) {
  const caseId = await caseIdFrom(params);
  if (!caseId) return json(404, { error: 'not_found' });
  return handlePost(req, vault.PutIdentifierRequest, async ({ body, demo }) => {
    const { kind, subject } = body;
    if (demo) {
      const masked = demoMask(kind, body.value);
      if (!masked) return json(400, { error: kind === 'bank_routing' && /^\d{9}$/.test(body.value) ? 'routing_checksum_failed' : `${kind}_invalid` });
      return json(200, { identifier: { kind, subject, masked }, state: demoStateAfterSave(caseId, kind, subject, masked) } satisfies IdentifierSavedResponse);
    }

    const stored = await callService('vault', 'PUT', `/cases/${caseId}/identifiers`, body);
    if (stored.status !== 200) return relay(stored);
    const summary = vault.IdentifierSummary.safeParse(stored.body).data;
    if (!summary) return json(502, { error: 'service_unavailable' });

    const turn = await callService('interview', 'POST', `/cases/${caseId}/interview/identifier-saved`, { kind, subject });
    const state = turn.status === 200 ? (interview.InterviewState.safeParse(turn.body).data ?? null) : null;
    const result: IdentifierSavedResponse = { identifier: { kind, subject, masked: summary.masked }, state };
    if (!state) result.interviewError = errorCode(turn.body) ?? 'service_unavailable';
    return json(200, result);
  });
}
