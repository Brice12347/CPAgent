import { auth } from '@clerk/nextjs/server';
import { Landing } from '../components/Landing.tsx';
import { Portal } from '../components/Portal.tsx';
import { demoView, parseDemoStep } from '../lib/demo-data.ts';
import { startDemoDocuments } from '../lib/demo-documents.ts';
import { isDemo } from '../lib/demo.ts';
import { loadPortal } from '../lib/portal.ts';
import type { PortalView } from '../lib/types.ts';

/**
 * Signed out: the landing page. Signed in: the client's single page, which steps through join,
 * consent, the interview with its private details, and finished, in that order.
 */
export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const demo = isDemo();
  let view: PortalView;
  if (demo) {
    const step = parseDemoStep((await searchParams).step);
    if (step === 'landing') return <Landing demo />;
    view = demoView(step);
    if (step === 'documents' && view.step === 'interview') view = { ...view, interview: startDemoDocuments() };
  } else {
    const { userId } = await auth();
    if (!userId) return <Landing demo={false} />;
    view = await loadPortal().catch((): PortalView => ({ step: 'unavailable' }));
  }
  // A new step remounts the view, so no state carries over from the last one.
  return <Portal key={view.step} view={view} demo={demo} />;
}
