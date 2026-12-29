import { tax } from '@cpagent/contracts';
import { idFrom } from '@cpagent/web-kit/api.ts';
import { fetchFile } from '@cpagent/web-kit/services.ts';
import { privateFile } from '../../../../../../lib/private-file.ts';

/** One official form, filled in, with the SSN and the refund account. It is made for this request and not stored. */
export async function GET(req: Request, { params }: { params: Promise<{ caseId: string; form: string }> }) {
  const id = await idFrom(params, 'caseId');
  const form = tax.TaxForm.safeParse((await params).form).data;
  const name = form === 'schedule_b' ? 'schedule-b' : 'form-1040';
  return privateFile(req, { 'application/pdf': 'pdf' }, name, id && form ? null : 'form_not_needed', async (demo) => (demo ? { status: 404, body: { error: 'form_not_needed' } } : fetchFile('forms', `/cases/${id}/forms/${form}`)));
}
