import styles from './landing.module.css';
import { ExampleChat } from './ExampleChat.tsx';
import { FadeOnScroll } from './FadeOnScroll.tsx';
import { ReturningClient } from './ReturningClient.tsx';
import { DemoNote } from './Shell.tsx';
import { Sky } from './Sky.tsx';
import { LiveStartLink, LiveText, StartLink } from './StartLink.tsx';
import { Wordmark } from './Wordmark.tsx';

type Props = {
  demo: boolean;
  signedIn?: boolean;
  /** True at /welcome, where a signed-in client may stay. At "/" they are taken to their interview. */
  stay?: boolean;
};

/** What a signed-out visitor sees at "/", and everyone at /welcome. */
export function Landing({ demo, signedIn = false, stay = false }: Props) {
  // Demo mode has no Clerk to ask.
  const Start = demo ? StartLink : LiveStartLink;
  const text = (visitor: string, client: string) => (demo ? (signedIn ? client : visitor) : <LiveText signedIn={signedIn} visitor={visitor} client={client} />);
  return (
    <>
      {demo ? <DemoNote /> : stay ? null : <ReturningClient />}
      <div className={styles.page}>
        <header className={styles.bar}>
          <Wordmark className={styles.wordmark} />
          <Start className={styles.signIn} signedIn={signedIn} visitor="Sign in" client="Your interview" />
        </header>
        <main>
          <div className={styles.hero}>
            <Sky moving centered />
            <div className={styles.words} data-sky-clear>
              <h1 className={styles.headline}>
                <span>Your taxes,</span> <span>talked through.</span>
              </h1>
              <p className={styles.lede}>
                CPAgent is an AI interviewer. It asks about your year in plain words, one topic at a time, and hands your answers to your CPA, who prepares and reviews your return.
              </p>
              <div className={styles.start}>
                <Start className={styles.button} signedIn={signedIn} visitor="Get started" client="Continue your interview" />
                <p className={styles.code}>{text('You will need the invitation code from your CPA.', 'Your answers so far are saved.')}</p>
              </div>
            </div>
          </div>

          <FadeOnScroll />
          <div className={styles.below}>
            <section className={styles.example} aria-labelledby="example-title">
              <h2 id="example-title" className={styles.title} data-fade="">
                <span>You say it your way.</span> <span>Your CPA gets it in order.</span>
              </h2>
              <ExampleChat />
            </section>

            <section className={styles.facts} aria-labelledby="facts-title">
              <h2 id="facts-title" className={styles.title} data-fade="">
                Good to know first
              </h2>
              <dl>
                <div data-fade="">
                  <dt>What it asks about</dt>
                  <dd>Wages, interest and dividends. If your year had more in it, say so: it is noted for your CPA to go over with you.</dd>
                </div>
                <div data-fade="">
                  <dt>What it leaves to your CPA</dt>
                  <dd>All tax advice, and anything about what you owe or get back.</dd>
                </div>
                <div data-fade="">
                  <dt>Where private details go</dt>
                  <dd>Your Social Security number, date of birth and bank details have their own fields, outside the chat. The AI is never shown them.</dd>
                </div>
                <div data-fade="">
                  <dt>If you need to stop</dt>
                  <dd>Close the page. Your answers are saved as you go, and you pick up at the same question.</dd>
                </div>
              </dl>
            </section>

            <section className={styles.last} aria-labelledby="start-title" data-fade="">
              <h2 id="start-title" className={styles.title}>
                Have your W-2 to hand?
              </h2>
              <p>{text('Start now, and stop whenever you like.', 'Carry on where you left off, and stop whenever you like.')}</p>
              <Start className={styles.button} signedIn={signedIn} visitor="Get started" client="Continue your interview" />
            </section>
          </div>
        </main>
      </div>
    </>
  );
}
