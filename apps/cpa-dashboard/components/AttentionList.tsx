import { attentionTitles } from '@cpagent/findings/attention.ts';
import type { Attention, AttentionGroup } from '@cpagent/findings/attention.ts';
import type { CaseStatus, Evidence } from '../lib/types.ts';
import styles from './case.module.css';
import { ui } from './ui.tsx';

type Props = {
  items: Attention[];
  /** What could not be loaded, so the list may lack something. */
  gaps: string[];
  status: CaseStatus;
  readOnly: boolean;
  onShow: (evidence: Evidence, from: HTMLElement) => void;
  onFill: (key: string) => void;
  onEnter: (key: string) => void;
};

const list = new Intl.ListFormat('en-US');
const GROUPS: AttentionGroup[] = ['decide', 'ask', 'check'];

/** What needs the CPA, decisions first. */
export function AttentionList({ items, gaps, status, readOnly, onShow, onFill, onEnter }: Props) {
  return (
    <section id="attention" aria-labelledby="attention-title" className={styles.section}>
      <h2 id="attention-title" className={ui.title}>
        Needs your attention {items.length > 0 ? <span className={styles.count}>{items.length}</span> : null}
      </h2>
      {gaps.length > 0 ? (
        <p className={ui.notLoaded} role="alert">
          <strong>This list may be incomplete.</strong> CPAgent could not load {list.format(gaps)}. Reload the page to try again.
        </p>
      ) : null}
      {status === 'interviewing' || status === 'open' ? <p className={ui.muted}>{status === 'open' ? 'The client has not started yet.' : 'The interview is still going on, so this list can grow.'}</p> : null}
      {items.length === 0 && gaps.length === 0 && status !== 'open' ? <p>Nothing is flagged, and no question is open.</p> : null}
      {GROUPS.map((g) => {
        const rows = items.filter((i) => i.group === g);
        return rows.length === 0 ? null : (
          <div key={g} className={styles.attention} data-group={g}>
            <h3>{attentionTitles[g]}</h3>
            <ul>
              {rows.map((i) => (
                <li key={i.id}>
                  <p>
                    <strong>{i.what}.</strong> {i.text}
                  </p>
                  <div className={ui.buttons}>
                    {i.evidence ? (
                      <button type="button" className={ui.quiet} onClick={(e) => onShow(i.evidence!, e.currentTarget)}>
                        Show<span className={ui.visuallyHidden}>: {i.what}</span>
                      </button>
                    ) : null}
                    {i.fill && !readOnly ? (
                      <button type="button" className={ui.quiet} onClick={() => onFill(i.fill!)}>
                        {i.what === 'Two different values' ? 'Change the answer' : 'Fill it in'}
                        <span className={ui.visuallyHidden}>: {i.text}</span>
                      </button>
                    ) : null}
                    {i.enter && !readOnly ? (
                      <button type="button" className={ui.quiet} onClick={() => onEnter(i.enter!)}>
                        {i.what === 'Private detail not entered' ? 'Enter it' : 'Enter the first one'}
                        <span className={ui.visuallyHidden}>: {i.text}</span>
                      </button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}
