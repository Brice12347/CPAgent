import { Uuid } from '@cpagent/contracts';
import { isDemo } from '@cpagent/web-kit/demo.ts';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { CaseView } from '../../../components/CaseView.tsx';
import { NotForYou } from '../../../components/NotForYou.tsx';
import { Shell } from '../../../components/Shell.tsx';
import ui from '../../../components/ui.module.css';
import { loadCase, whoIsIt } from '../../../lib/load.ts';
import { loadProblem } from '../../../lib/wording.ts';

/** One return: what needs attention, the answers with their sources, and the evidence beside them. */
export default async function CasePage({ params, searchParams }: { params: Promise<{ caseId: string }>; searchParams: Promise<{ show?: string | string[] }> }) {
  const who = await whoIsIt();
  if (who === 'signed_out') redirect('/sign-in');
  if (who !== 'cpa') return <NotForYou who={who} />;
  const { caseId } = await params;
  const file = Uuid.safeParse(caseId).success ? await loadCase(caseId) : ({ ok: false, error: 'case_not_found' } as const);
  return (
    <Shell demo={isDemo()} signedIn>
      {file.ok ? (
        <CaseView file={file.data} showMessages={(await searchParams).show === 'messages'} now={new Date().toISOString()} />
      ) : (
        <section className={ui.lone}>
          <h1 className={ui.name}>{file.error === 'case_not_found' ? 'There is no such return' : 'This return could not be loaded'}</h1>
          <p>{file.error === 'case_not_found' ? 'It may belong to another practice, or the address is not complete.' : loadProblem(file.error)}</p>
          <p>
            <Link href="/">All clients</Link>
          </p>
        </section>
      )}
    </Shell>
  );
}
