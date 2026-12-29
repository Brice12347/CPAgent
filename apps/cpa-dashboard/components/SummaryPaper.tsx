import type { ReactNode } from 'react';
import Link from 'next/link';
import { counted, dollars, resultText } from '../lib/computed.ts';
import type { Summary } from '../lib/types.ts';
import { stageName } from '../lib/moves.ts';
import { PrintButton } from './PrintButton.tsx';
import styles from './summary.module.css';
import { When } from './ui.tsx';
import ui from './ui.module.css';

type Line = Summary['lines'][number];
type Group = Summary['zeros'][number];
type Value = Summary['otherValues'][number];

const place = (form: Line['form'], line: string) => (form === '1040' ? line : `Schedule B ${line}`);
const listed = (form: Line['form'], lines: readonly string[]) => `${form === '1040' ? '' : 'Schedule B '}${lines.length === 1 ? 'line' : 'lines'} ${lines.join(', ')}`.replace(/^./, (c) => c.toUpperCase());

/** The detailed summary on one sheet: what to act on first, then how each line was reached. */
export function SummaryPaper({ caseId, summary: s, client }: { caseId: string; summary: Summary; client: string | null }) {
  return (
    <article className={styles.paper}>
      <div className={styles.tools}>
        <Link href={`/cases/${caseId}`}>Back to the return</Link>
        <PrintButton />
      </div>
      <header>
        <h1 className={ui.name}>{client ?? 'Client'}</h1>
        <p>
          Summary of the {s.taxYear} federal return. {stageName[s.caseStatus]}. Prepared <When iso={s.preparedAt} time />.
        </p>
        <p className={styles.result}>{resultText(s.result)}</p>
        <p className={ui.muted}>
          CPAgent put this together from the recorded answers and tax forms, by fixed rules. It is for you to check, and the client does not see it.
          {s.drafts.length > 0 ? ` Rules from IRS drafts need another look once the final versions are out: ${s.drafts.map((d) => d.title).join('; ')}.` : ''}
        </p>
      </header>

      <Items title="Flagged items" items={s.flagged} none="Nothing is flagged." />
      <Items title="Missing documents" items={s.missingDocuments} none="No document seems to be missing." />
      <Items title="Open questions" items={s.openQuestions} none="No question is open." />

      <Section title="Suggestions">
        {s.suggestions.length === 0 ? (
          <p>None. A suggestion is made only when it is certain from the recorded facts. What could still change the return is under “To confirm”.</p>
        ) : (
          <ul className={styles.items}>
            {s.suggestions.map((x) => (
              <li key={x.text}>
                <p>
                  <strong>{x.text}</strong> {x.rule}
                </p>
                <Values values={x.values} />
                <Published sources={x.publishedIn} />
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="How the return was filled in">
        <h3>Forms</h3>
        <ul className={styles.items}>
          {s.forms.map((f) => (
            <li key={f.form}>
              <p>
                <strong>
                  {f.title}: {f.used === null ? 'not known yet' : f.used ? 'used' : 'not used'}.
                </strong>{' '}
                {f.why}
              </p>
            </li>
          ))}
        </ul>
        <h3>Lines with an amount</h3>
        <div className={styles.lines}>
          {s.lines.map((l) => (
            <LineEntry key={`${l.form}.${l.line}`} line={l} />
          ))}
        </div>
        <Groups title="Lines that are $0" groups={s.zeros} />
        <Groups title="Lines that stay empty" groups={s.empty} />
      </Section>

      {s.otherValues.length > 0 ? (
        <Section title="Other recorded answers">
          <Values values={s.otherValues} />
        </Section>
      ) : null}

      <Section title="To confirm">
        <ul className={styles.items}>
          {s.toConfirm.map((c) => (
            <li key={c.question}>
              <p>
                {c.statement ? <strong>Assumed: {c.statement} </strong> : null}
                {c.question}
              </p>
              <p className={ui.muted}>
                {c.statement ? `If the assumption is wrong: ${c.ifWrong}` : c.ifWrong}
                {c.lines.length > 0 ? ` (${c.lines.length === 1 ? 'line' : 'lines'} ${c.lines.join(', ')})` : ''}
              </p>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="What CPAgent leaves out">
        <ul className={styles.items}>
          {s.notCovered.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      </Section>
    </article>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={styles.section}>
      <h2 className={ui.title}>{title}</h2>
      {children}
    </section>
  );
}

function Items({ title, items, none }: { title: string; items: Summary['flagged']; none: string }) {
  return (
    <Section title={title}>
      {items.length === 0 ? (
        <p>{none}</p>
      ) : (
        <ul className={styles.items}>
          {items.map((i, n) => (
            <li key={n}>
              <p>
                <strong>{i.what}.</strong> {i.text}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

/** The lines an amount comes from. Those that are $0 are only counted: they are listed further down. */
function usesText(uses: Line['uses']): string {
  const shown = uses.filter((u) => u.value !== 0).map((u) => `line ${place(u.form, u.line)} (${u.value === null ? 'empty' : dollars(u.value)})`);
  const zeros = uses.length - shown.length;
  if (shown.length === 0) return zeros === 1 ? 'The line it uses is $0.' : `All ${zeros} lines it uses are $0.`;
  return `From ${shown.join(', ')}${zeros > 0 ? `, and ${counted(zeros, 'line')} of $0` : ''}.`;
}

function LineEntry({ line: l }: { line: Line }) {
  return (
    <div className={styles.line}>
      <span className={styles.number}>{place(l.form, l.line)}</span>
      <div>
        <h4>{l.label}</h4>
        <p>{l.why}</p>
        {l.uses.length > 0 ? <p>{usesText(l.uses)}</p> : null}
        <Values values={l.values} />
        {l.payers.length > 0 ? (
          <ul className={styles.values}>
            {l.payers.map((p, i) => (
              <li key={i}>
                {p.payer ?? 'No name on file'}: {dollars(p.amount)}
              </li>
            ))}
          </ul>
        ) : null}
        {l.assumes.length > 0 ? (
          <p>
            <b>Assumes:</b> {l.assumes.join(' ')}
          </p>
        ) : null}
        <Published sources={l.publishedIn} />
      </div>
      <span className={styles.amount}>{l.value === null ? '' : dollars(l.value)}</span>
    </div>
  );
}

/** Each value with its source, so it can be traced back on paper too. */
function Values({ values }: { values: readonly Value[] }) {
  return values.length === 0 ? null : (
    <ul className={styles.values}>
      {values.map((v) => (
        <li key={`${v.label} ${v.at}`}>
          {v.label}: <strong>{v.value}</strong>.{' '}
          <span className={ui.muted}>
            {v.source}, <When iso={v.at} />
            {v.uncertain ? '. Hard to read' : ''}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Published({ sources }: { sources: Line['publishedIn'] }) {
  const titles = [...new Set(sources.map((x) => x.title))];
  return sources.length === 0 ? null : <p className={ui.muted}>Rule: {titles.map((t) => `${t}: ${sources.filter((x) => x.title === t).map((x) => x.section).join(', ')}`).join('; ')}.</p>;
}

function Groups({ title, groups }: { title: string; groups: readonly Group[] }) {
  return groups.length === 0 ? null : (
    <>
      <h3>{title}</h3>
      <ul className={styles.items}>
        {groups.map((g) => (
          <li key={`${g.form} ${g.lines[0]}`}>
            <p>
              <strong>{listed(g.form, g.lines)}.</strong> {g.why}
            </p>
            {g.assumes.length > 0 ? (
              <p>
                <b>Assumes:</b> {g.assumes.join(' ')}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
    </>
  );
}
