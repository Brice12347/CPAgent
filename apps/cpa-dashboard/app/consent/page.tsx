import { isDemo } from '@cpagent/web-kit/demo.ts';
import { redirect } from 'next/navigation';
import { NotForYou } from '../../components/NotForYou.tsx';
import { Shell } from '../../components/Shell.tsx';
import { Wording } from '../../components/Wording.tsx';
import { loadConsentText, whoIsIt } from '../../lib/load.ts';

/** The Section 7216 consent wording that clients sign. */
export default async function ConsentPage() {
  const who = await whoIsIt();
  if (who === 'signed_out') redirect('/sign-in');
  if (who !== 'cpa') return <NotForYou who={who} />;
  return (
    <Shell demo={isDemo()} signedIn here="consent">
      <Wording text={await loadConsentText()} />
    </Shell>
  );
}
