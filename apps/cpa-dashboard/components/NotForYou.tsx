import type { Person } from '../lib/person.ts';
import { Shell } from './Shell.tsx';
import { SignOut } from './SignOut.tsx';
import ui from './ui.module.css';

const TEXT: Record<Exclude<Person, 'cpa' | 'signed_out'>, { title: string; body: string }> = {
  client: { title: 'This side is for the CPA', body: 'You are signed in with a client account. Your interview and your tax forms are on the client site.' },
  no_account: { title: 'This sign-in has no practice', body: 'You are signed in, but the account does not belong to a CPA here. If you are a client, use the client site and the code your CPA sent you.' },
  refused: { title: 'Your sign-in was refused', body: 'You are signed in, but CPAgent did not accept it. Sign out, then sign in again. If you see this again, tell the person who set up CPAgent: this site may not be on the list of allowed addresses, or a second sign-in step may be missing.' },
  unavailable: { title: 'CPAgent is not answering', body: 'Nothing is lost. Reload the page in a minute.' },
};

/** For everyone but the CPA. Nothing about any client is loaded before this. */
export function NotForYou({ who }: { who: Exclude<Person, 'cpa' | 'signed_out'> }) {
  const { title, body } = TEXT[who];
  const portal = process.env.CLIENT_PORTAL_URL;
  return (
    <Shell demo={false} signedIn={false}>
      <section className={ui.lone}>
        <h1 className={ui.name}>{title}</h1>
        <p>{body}</p>
        <div className={ui.buttons}>
          {portal && (who === 'client' || who === 'no_account') ? (
            <a className={ui.primary} href={portal}>
              Go to the client site
            </a>
          ) : null}
          <span className={ui.linkLike}>
            <SignOut />
          </span>
        </div>
      </section>
    </Shell>
  );
}
