import { auth } from '@clerk/nextjs/server';
import { cases, consent, documents, forms, identity, interview, messaging, summary, tax, vault } from '@cpagent/contracts';
import { isDemo } from '@cpagent/web-kit/demo.ts';
import { callService, errorCode } from '@cpagent/web-kit/services.ts';
import type { ServiceName } from '@cpagent/web-kit/services.ts';
import { z } from 'zod';
import { demoCase, demoConsentText, demoOverview } from './demo-data.ts';
import { demoMessages } from './messages.ts';
import { personFrom } from './person.ts';
import type { Person } from './person.ts';
import type { Summary, CaseFile, ConsentText, DocumentEntry, Overview, Part } from './types.ts';

/**
 * Loads what a page shows, on the server. Each part stands alone: one that fails says so on the
 * page, and never looks like "there is nothing". Every read is audited by the service it goes to.
 */

/** Who is asking. Nothing else is loaded for anyone but the CPA. Only someone without a session is sent to sign-in. */
export async function whoIsIt(): Promise<Person> {
  if (isDemo()) return 'cpa';
  const { userId } = await auth();
  return userId ? personFrom(await callService('identity', 'GET', '/me')) : 'signed_out';
}

async function part<S extends z.ZodType>(service: ServiceName, path: string, schema: S): Promise<Part<z.infer<S>>> {
  const res = await callService(service, 'GET', path);
  if (res.status !== 200) return { ok: false, error: errorCode(res.body) ?? 'service_unavailable' };
  const parsed = schema.safeParse(res.body);
  return parsed.success ? { ok: true, data: parsed.data } : { ok: false, error: 'bad_answer' };
}

/** The active wording, or null when the practice has none. */
export async function loadConsentText(): Promise<Part<ConsentText | null>> {
  if (isDemo()) return demoConsentText();
  const text = await part('consent', '/consent-texts/active', consent.ConsentText);
  return !text.ok && text.error === 'no_active_consent_text' ? { ok: true, data: null } : text;
}

export async function loadOverview(): Promise<Overview> {
  if (isDemo()) return { ...demoOverview(), unread: { ok: true, data: demoMessages.unread() } };
  const [clients, invitations, list, unread, consentText] = await Promise.all([
    part('identity', '/clients', z.array(identity.UserSummary)),
    part('identity', '/invitations', z.array(identity.Invitation)),
    part('case', '/cases', z.array(cases.Case)),
    part('messaging', '/messages/unread', z.array(messaging.Unread)),
    loadConsentText(),
  ]);
  return { clients, invitations, cases: list, unread, consentText };
}

async function loadDocuments(caseId: string): Promise<Part<DocumentEntry[]>> {
  const list = await part('documents', `/cases/${caseId}/documents`, z.array(documents.Document));
  if (!list.ok) return list;
  const newest = [...list.data].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { ok: true, data: await Promise.all(newest.map(async (doc) => ({ doc, detail: await part('documents', `/documents/${doc.id}`, documents.DocumentDetail) }))) };
}

/** Everything about one return, or why the return itself could not be loaded. */
export async function loadCase(caseId: string): Promise<Part<CaseFile>> {
  if (isDemo()) return demoCase(caseId);
  // The return first: without access to it, nothing else is asked for.
  const kase = await part('case', `/cases/${caseId}`, cases.Case);
  if (!kase.ok) return kase;
  const [clients, state, notes, facts, docs, computed, filled, identifiers, consents, consentText] = await Promise.all([
    part('identity', '/clients', z.array(identity.UserSummary)),
    part('interview', `/cases/${caseId}/interview`, interview.InterviewState),
    part('interview', `/cases/${caseId}/interview/notes`, z.array(interview.InterviewNote)),
    part('case', `/cases/${caseId}/facts?history=true`, z.array(cases.Fact)),
    loadDocuments(caseId),
    kase.data.status === 'open' ? ({ ok: true, data: null } as const) : part('tax-engine', `/cases/${caseId}/return`, tax.CaseReturn),
    kase.data.status === 'open' || kase.data.status === 'interviewing' ? ({ ok: true, data: null } as const) : part('forms', `/cases/${caseId}/forms`, forms.CaseForms),
    part('vault', `/cases/${caseId}/identifiers`, z.array(vault.IdentifierSummary)),
    part('consent', `/cases/${caseId}/consents`, z.array(consent.Consent)),
    loadConsentText(),
  ]);
  const found = clients.ok ? clients.data.find((c) => c.id === kase.data.clientUserId) : undefined;
  const client: CaseFile['client'] = clients.ok ? (found ? { ok: true, data: { displayName: found.displayName, email: found.email } } : { ok: false, error: 'client_not_found' }) : clients;
  return { ok: true, data: { case: kase.data, client, interview: state, notes, facts, documents: docs, computed, forms: filled, identifiers, consents, consentText } };
}

/** The detailed summary, with the client's name, or why it could not be loaded. */
export async function loadSummary(caseId: string): Promise<Part<{ summary: Summary; client: string | null }>> {
  if (isDemo()) return { ok: false, error: 'not_in_demo' };
  const made = await part('summary', `/cases/${caseId}/summary`, summary.CaseSummary);
  if (!made.ok) return made;
  const [kase, clients] = await Promise.all([part('case', `/cases/${caseId}`, cases.Case), part('identity', '/clients', z.array(identity.UserSummary))]);
  const client = kase.ok && clients.ok ? clients.data.find((c) => c.id === kase.data.clientUserId) : undefined;
  return { ok: true, data: { summary: made.data, client: client?.displayName ?? null } };
}
