import styles from './finished.module.css';
import type { ShellProps } from './Portal.tsx';
import { Shell } from './Shell.tsx';
import { Headline, ui } from './ui.tsx';

/** The closing view: a quiet statement over a horizon of light. */
export function Finished({ shell, name }: { shell: ShellProps; name: string }) {
  const first = name.trim().split(/\s+/)[0];
  return (
    <Shell {...shell}>
      <section className={styles.stage} aria-labelledby="finished-title">
        <div className={styles.copy}>
          <Headline lead="Thank" rest={first ? `you, ${first}` : 'you'} id="finished-title" />
          <p className={ui.lede}>Your interview is complete. Your CPA has your answers and will review your return. If anything else is needed, they will contact you.</p>
        </div>
        <div className={styles.horizon} aria-hidden="true" />
      </section>
    </Shell>
  );
}
