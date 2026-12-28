import type { ShellProps } from './Portal.tsx';
import { Shell } from './Shell.tsx';
import { Headline, Stage, ui } from './ui.tsx';
import styles from './views.module.css';

/** A single calm statement for the states with nothing to do yet. */
export function Notice({ shell, lead, rest, body, retry }: { shell: ShellProps; lead: string; rest: string; body: string; retry?: () => void }) {
  return (
    <Shell {...shell}>
      <div className={styles.center}>
        <Stage labelledBy="notice-title">
          <Headline lead={lead} rest={rest} id="notice-title" />
          <p className={ui.lede}>{body}</p>
          {retry ? (
            <button type="button" className={ui.quiet} onClick={retry}>
              Try again
            </button>
          ) : null}
        </Stage>
      </div>
    </Shell>
  );
}
