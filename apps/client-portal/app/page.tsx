import { auth } from '@clerk/nextjs/server';
import { redirect } from 'next/navigation';
import { Portal } from '../components/Portal.tsx';
import { demoView, parseDemoStep } from '../lib/demo-data.ts';
import { isDemo } from '../lib/demo.ts';
import { loadPortal } from '../lib/portal.ts';
import type { PortalView } from '../lib/types.ts';

/** The client's single page: join, consent, interview, secure fields and finished, in that order. */
export default async function Home({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const demo = isDemo();
  let view: PortalView;
  if (demo) {
    view = demoView(parseDemoStep((await searchParams).step));
  } else {
    const { userId } = await auth();
    if (!userId) redirect('/sign-in');
    view = await loadPortal().catch((): PortalView => ({ step: 'unavailable' }));
  }
  // A new step remounts the view, so no state carries over from the last one.
  return <Portal key={view.step} view={view} demo={demo} />;
}
