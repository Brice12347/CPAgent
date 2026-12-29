import type { ShellProps } from './Portal.tsx';
import { Shell } from './Shell.tsx';
import { Headline, ui } from './ui.tsx';
import styles from './views.module.css';

/** One statement, for the states with nothing to do yet. */
export function Notice({ shell, title, body, retry }: { shell: ShellProps; title: string; body: string; retry?: () => void }) {
  return (
    <Shell {...shell} sky="still">
      <section className={styles.open} aria-labelledby="notice-title">
        <div className={styles.words} data-sky-clear>
          <Headline id="notice-title">{title}</Headline>
          <p className={ui.lede}>{body}</p>
          {retry ? (
            <button type="button" className={ui.onSky} onClick={retry}>
              Try again
            </button>
          ) : null}
        </div>
      </section>
    </Shell>
  );
}
