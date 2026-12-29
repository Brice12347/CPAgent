import { SignIn } from '@clerk/nextjs';
import { Shell } from '../../../components/Shell.tsx';
import { Headline, ui } from '../../../components/ui.tsx';
import views from '../../../components/views.module.css';
import { isDemo } from '../../../lib/demo.ts';
import { clerkAppearance } from './appearance.ts';

/** Sign-in, and sign-up for invited clients, through Clerk's form styled to match the portal. */
export default function SignInPage() {
  const demo = isDemo();
  const hasClerk = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY) || !demo;
  return (
    <Shell demo={demo} signOut={false} sky="still">
      <section className={views.split} aria-labelledby="sign-in-title">
        <div className={views.words} data-sky-clear>
          <Headline id="sign-in-title">Sign in to continue</Headline>
          <p className={ui.lede}>Pick up your tax interview where you left off. New here? Create an account with the email address your CPA invited.</p>
        </div>
        {hasClerk ? (
          <SignIn withSignUp path="/sign-in" routing="path" fallbackRedirectUrl="/" appearance={clerkAppearance} />
        ) : (
          <p className={`${ui.sheet} ${views.panel}`}>Set NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY to preview the sign-in form in demo mode.</p>
        )}
      </section>
    </Shell>
  );
}
