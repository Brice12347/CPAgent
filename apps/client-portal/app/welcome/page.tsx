import { auth } from '@clerk/nextjs/server';
import { Landing } from '../../components/Landing.tsx';
import { isDemo } from '../../lib/demo.ts';

/**
 * The landing page for everyone, where the CPAgent name in the bar leads. Unlike "/", it does not
 * take a signed-in client on to their interview: it offers a way back to it.
 */
export default async function Welcome() {
  if (isDemo()) return <Landing demo signedIn />;
  const { userId } = await auth();
  return <Landing demo={false} signedIn={userId !== null} stay />;
}
