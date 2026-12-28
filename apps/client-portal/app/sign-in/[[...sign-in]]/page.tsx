import { SignIn } from '@clerk/nextjs';
import { Shell } from '../../../components/Shell.tsx';
import { Headline, ui } from '../../../components/ui.tsx';
import { isDemo } from '../../../lib/demo.ts';
import { clerkAppearance } from './appearance.ts';
import styles from './sign-in.module.css';

/** Sign-in, and sign-up for invited clients, through Clerk's form styled to match the portal. */
export default function SignInPage() {
  const demo = isDemo();
  const hasClerk = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY) || !demo;
  return (
    <Shell demo={demo} signOut={false}>
      <section className={styles.stage} aria-labelledby="sign-in-title">
        <div className={styles.copy}>
          <Headline lead="Sign" rest="in to continue" id="sign-in-title" />
          <p className={ui.lede}>Pick up your tax interview where you left off. New here? Create an account with the email your CPA invited.</p>
        </div>
        {hasClerk ? (
          <SignIn withSignUp path="/sign-in" routing="path" fallbackRedirectUrl="/" appearance={clerkAppearance} />
        ) : (
          <p className={`${ui.card} ${styles.placeholder}`}>Set NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY to preview the sign-in form in demo mode.</p>
        )}
      </section>
    </Shell>
  );
}
