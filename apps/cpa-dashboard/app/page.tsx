import { isDemo } from '@cpagent/web-kit/demo.ts';
import { redirect } from 'next/navigation';
import { ClientList } from '../components/ClientList.tsx';
import { NotForYou } from '../components/NotForYou.tsx';
import { Shell } from '../components/Shell.tsx';
import { loadOverview, whoIsIt } from '../lib/load.ts';

/** Every client and return, with what waits for the CPA first. */
export default async function Home() {
  const who = await whoIsIt();
  if (who === 'signed_out') redirect('/sign-in');
  if (who !== 'cpa') return <NotForYou who={who} />;
  return (
    <Shell demo={isDemo()} signedIn here="clients">
      <ClientList overview={await loadOverview()} portalUrl={process.env.CLIENT_PORTAL_URL ?? null} now={new Date().toISOString()} />
    </Shell>
  );
}
