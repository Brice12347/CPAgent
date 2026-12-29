import { Uuid } from '@cpagent/contracts';
import { isDemo } from '@cpagent/web-kit/demo.ts';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { NotForYou } from '../../../../components/NotForYou.tsx';
import { Shell } from '../../../../components/Shell.tsx';
import { SummaryPaper } from '../../../../components/SummaryPaper.tsx';
import ui from '../../../../components/ui.module.css';
import { loadSummary, whoIsIt } from '../../../../lib/load.ts';
import { loadProblem } from '../../../../lib/wording.ts';

const WHY: Record<string, string> = {
  interview_not_finished: 'The summary is written once the interview is finished.',
  tax_year_not_supported: 'CPAgent has no tax rules for the year of this return, so there is no summary.',
  not_in_demo: 'Demo mode has no summary.',
  case_not_found: 'There is no such return. It may belong to another practice, or the address is not complete.',
  case_changed: 'The answers have just changed. Reload the page.',
};

/** The detailed summary of one return, on a sheet that can be read or printed. */
export default async function SummaryPage({ params }: { params: Promise<{ caseId: string }> }) {
  const who = await whoIsIt();
  if (who === 'signed_out') redirect('/sign-in');
  if (who !== 'cpa') return <NotForYou who={who} />;
  const { caseId } = await params;
  const known = Uuid.safeParse(caseId).success;
  const made = known ? await loadSummary(caseId) : ({ ok: false, error: 'case_not_found' } as const);
  return (
    <Shell demo={isDemo()} signedIn>
      {made.ok ? (
        <SummaryPaper caseId={caseId} summary={made.data.summary} client={made.data.client} />
      ) : (
        <section className={ui.lone}>
          <h1 className={ui.name}>No summary to show</h1>
          <p>{WHY[made.error] ?? loadProblem(made.error)}</p>
          <p>{known ? <Link href={`/cases/${caseId}`}>Back to the return</Link> : <Link href="/">All clients</Link>}</p>
        </section>
      )}
    </Shell>
  );
}
