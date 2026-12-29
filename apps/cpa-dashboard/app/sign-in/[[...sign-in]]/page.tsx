import { SignIn } from '@clerk/nextjs';
import { isDemo } from '@cpagent/web-kit/demo.ts';
import { Shell } from '../../../components/Shell.tsx';
import ui from '../../../components/ui.module.css';
import { clerkAppearance } from './appearance.ts';

/** Sign-in for the CPA. There is no sign-up here: a practice is set up once, and clients join on their own site. */
export default function SignInPage() {
  const hasClerk = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY) || !isDemo();
  return (
    <Shell demo={isDemo()} signedIn={false}>
      <section className={ui.signIn} aria-labelledby="sign-in-title">
        <div>
          <h1 id="sign-in-title" className={ui.name}>
            Sign in to your practice
          </h1>
          <p>For the CPA. Clients sign in on their own site.</p>
        </div>
        {hasClerk ? <SignIn withSignUp={false} path="/sign-in" routing="path" fallbackRedirectUrl="/" appearance={clerkAppearance} /> : <p className={ui.paper}>Set NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY to preview the sign-in form in demo mode.</p>}
      </section>
    </Shell>
  );
}
