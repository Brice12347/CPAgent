'use client';

import { useRouter } from 'next/navigation';
import type { DemoStep } from '../lib/demo-data.ts';
import type { PortalView } from '../lib/types.ts';
import { ConsentStep } from './ConsentStep.tsx';
import { Interview } from './Interview.tsx';
import { JoinStep } from './JoinStep.tsx';
import { Notice } from './Notice.tsx';

export type ShellProps = { demo: boolean; signOut: boolean };

/** Shows the step the server chose. After a step is done, the server decides the next one. */
export function Portal({ view, demo }: { view: PortalView; demo: boolean }) {
  const router = useRouter();
  const shell: ShellProps = { demo, signOut: !demo };
  const advance = (next: DemoStep) => (demo ? router.push(`/?step=${next}`) : router.refresh());

  switch (view.step) {
    case 'join':
      return <JoinStep shell={shell} onDone={() => advance('consent')} />;
    case 'consent':
      if (!view.text) {
        return <Notice shell={shell} lead="Almost" rest="ready" body="Your CPA is still preparing the consent form. Check back after they let you know it is ready." />;
      }
      return <ConsentStep shell={shell} demo={demo} caseId={view.caseId} name={view.name} text={view.text} onDone={() => advance('interview')} />;
    case 'interview':
      return <Interview key={view.caseId} shell={shell} demo={demo} view={view} />;
    case 'no_case':
      return <Notice shell={shell} lead="Almost" rest="ready" body="Your CPA has not opened your tax return yet. Check back after they let you know." />;
    case 'not_client':
      return <Notice shell={shell} lead="Clients" rest="only" body="This portal is for your clients. You are signed in with a CPA account." />;
    case 'unavailable':
      return <Notice shell={shell} lead="Unable" rest="to load your return" body="The service did not respond. Try again in a few minutes." retry={() => router.refresh()} />;
  }
}
