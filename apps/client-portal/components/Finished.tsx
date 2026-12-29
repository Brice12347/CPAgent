import type { ReactNode } from 'react';
import type { ShellProps } from './Portal.tsx';
import { Shell } from './Shell.tsx';
import { Headline, ui } from './ui.tsx';
import styles from './views.module.css';

/** The closing view: the work is done, so the sky opens again. */
export function Finished({ shell, name, onForms, children }: { shell: ShellProps; name: string; /** Opens the client's tax forms, to look at. Absent when there are none. */ onForms?: () => void; children?: ReactNode }) {
  const first = name.trim().split(/\s+/)[0];
  return (
    <Shell {...shell} sky="moving">
      <section className={styles.open} aria-labelledby="finished-title">
        <div className={styles.words} data-sky-clear>
          <Headline id="finished-title">{first ? `That is everything, ${first}.` : 'That is everything.'}</Headline>
          <p className={ui.lede}>Your CPA has your answers and will review your return. If anything else is needed, they will contact you. You can close this page.</p>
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
