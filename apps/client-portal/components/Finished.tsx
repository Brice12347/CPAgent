import type { ShellProps } from './Portal.tsx';
import { Shell } from './Shell.tsx';
import { Headline, ui } from './ui.tsx';
import styles from './views.module.css';

/** The closing view: the work is done, so the sky opens again. */
export function Finished({ shell, name }: { shell: ShellProps; name: string }) {
  const first = name.trim().split(/\s+/)[0];
  return (
    <Shell {...shell} sky="moving">
      <section className={styles.open} aria-labelledby="finished-title">
        <div className={styles.words} data-sky-clear>
          <Headline id="finished-title">{first ? `That is everything, ${first}.` : 'That is everything.'}</Headline>
          <p className={ui.lede}>Your CPA has your answers and will review your return. If anything else is needed, they will contact you. You can close this page.</p>
        </div>
      </section>
    </Shell>
  );
}
