import type { ReactNode } from 'react';
import { Messages } from './Messages.tsx';
import type { ClientMessages } from './Messages.tsx';
import type { ShellProps } from './Portal.tsx';
import { Shell } from './Shell.tsx';
import { Headline, ui } from './ui.tsx';
import styles from './views.module.css';

/** The closing view: the work is done, so the sky opens again. */
export function Finished({ shell, messages, name, onForms, children }: { shell: ShellProps; messages: ClientMessages; name: string; /** Opens the client's tax forms, to look at. Absent when there are none. */ onForms?: () => void; children?: ReactNode }) {
  const first = name.trim().split(/\s+/)[0];
  return (
    <Shell {...shell} sky="moving" status={<Messages messages={messages} />}>
      <section className={styles.open} aria-labelledby="finished-title">
        <div className={styles.words} data-sky-clear>
          <Headline id="finished-title">{first ? `That is everything, ${first}.` : 'That is everything.'}</Headline>
          <p className={ui.lede}>Your CPA has your answers and will review your return. If they have a question, they will contact you. You can also write to them under Messages, or close this page.</p>
          {onForms ? (
            <button type="button" className={`${ui.quiet} ${styles.forms}`} onClick={onForms}>
              See the tax forms you added
            </button>
          ) : null}
        </div>
      </section>
      {children}
    </Shell>
  );
}
