'use client';

import { Fragment, useEffect, useState } from 'react';
import { answerOf, assumed, counted, dollars, drafts, effectOf, hasAmount, lineName, othersText, outcome, partsOf, publishedIn } from '../lib/computed.ts';
import type { AnswerGroup } from '../lib/answers.ts';
import type { CaseStatus, Computed, Part, TaxLine } from '../lib/types.ts';
import styles from './case.module.css';
import own from './computed.module.css';
import { NotLoaded, ui } from './ui.tsx';

type Props = {
  computed: Part<Computed | null>;
  taxYear: number;
  status: CaseStatus;
  /** Null when the answers could not be loaded. */
  groups: AnswerGroup[] | null;
  /** Decisions about the tax forms that are still open. */
  decisions: number;
  readOnly: boolean;
  onAnswer: (key: string) => void;
};

/** The return as the tax engine works it out now: each line with its reason and what it assumes. */
export function ComputedReturn(props: Props) {
  const { computed, taxYear } = props;
  return (
    <section id="computed" aria-labelledby="computed-title" className={styles.section}>
      <h2 id="computed-title" tabIndex={-1} className={ui.title}>
        Computed return
      </h2>
      {computed.ok ? (
        computed.data ? (
          <Return {...props} r={computed.data} />
        ) : (
          <p>The return is worked out once the client has started the interview.</p>
        )
      ) : computed.error === 'tax_year_not_supported' ? (
        <p>CPAgent has no tax rules for {taxYear}, so it works out nothing for this return.</p>
      ) : computed.error === 'not_in_demo' ? (
        <p>In demo mode, only the first return has numbers.</p>
      ) : (
        <NotLoaded what="The computed return" error={computed.error} />
      )}
    </section>
  );
}

function Return({ r, status, groups, decisions, readOnly, onAnswer }: Props & { r: Computed }) {
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  /** The line to go to, once it is on the page. */
  const [target, setTarget] = useState<{ id: string } | null>(null);
  useEffect(() => {
    if (!target) return;
    const row = document.getElementById(`line-${target.id}`);
    row?.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    row?.focus({ preventScroll: true });
  }, [target]);
  function goToLine(id: string) {
    const line = r.lines.find((l) => l.id === id);
    if (line && !hasAmount(line)) setAll(true);
    setTarget({ id });
  }
  const toggle = (id: string) => setOpen((was) => new Set(was.has(id) ? [...was].filter((x) => x !== id) : [...was, id]));

  const parts = partsOf(r.lines, (l) => all || hasAmount(l));
  const others = othersText(r.lines);
  const provisional = drafts(r);
  const rests = assumed(r);
  const more = r.toConfirm.filter((c) => c.assumed === null);
  const changing = readOnly ? [] : [status === 'interviewing' ? 'The interview is still going on.' : '', decisions > 0 ? `${counted(decisions, 'decision')} above ${decisions === 1 ? 'is' : 'are'} still open.` : ''].filter(Boolean);

  return (
    <>
      <div className={own.intro}>
        <p className={own.outcome}>{outcome(r)}</p>
        {changing.length > 0 ? <p>{changing.join(' ')} These numbers can still change.</p> : null}
        <p className={ui.muted}>
          Worked out from the answers on file, with the {r.taxYear} rules. It is a draft for you to check, and the client does not see it.
          {provisional.length > 0 ? ' Some rules come from IRS drafts. They are marked, and need another look once the final versions are out.' : ''}
        </p>
      </div>

      {r.needs.length > 0 ? (
        <div className={own.needs}>
          <h3>What is missing</h3>
          <ul>
            {r.needs.map((n) => (
              <li key={n.id}>
                <p>
                  {n.text} <span className={ui.muted}>{effectOf(n, r)}</span>
                </p>
                <Answers keys={n.facts} groups={groups} readOnly={readOnly} onAnswer={onAnswer} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <table className={own.lines}>
        <thead>
          <tr>
            <th scope="col">Line</th>
            <th scope="col">What it is and why</th>
            <th scope="col">Amount</th>
            <th scope="col">
              <span className={ui.visuallyHidden}>Details</span>
            </th>
          </tr>
        </thead>
        {parts.map((p) => (
          <tbody key={p.name}>
            <tr className={own.part}>
              <th scope="rowgroup" colSpan={4}>
                {p.name}
              </th>
            </tr>
            {p.lines.map((l) => (
              <Line key={l.id} line={l} r={r} groups={groups} readOnly={readOnly} open={open.has(l.id)} onToggle={() => toggle(l.id)} onLine={goToLine} onAnswer={onAnswer} />
            ))}
          </tbody>
        ))}
      </table>
      {others ? (
        <p>
          {others}{' '}
          <button type="button" className={ui.quiet} aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? 'Show only lines with an amount' : 'Show every line'}
          </button>
        </p>
      ) : null}
      <p className={ui.muted}>
        Schedule B: {r.scheduleB.required === null ? 'not known yet whether it is required' : r.scheduleB.required ? 'required' : 'not required on these numbers'}. {r.scheduleB.reason}
      </p>

      {rests.length > 0 ? (
        <details className={own.more}>
          <summary>{counted(rests.length, 'assumption')} to confirm</summary>
          <ul>
            {rests.map((c) => (
              <li key={c.id}>
                <p>
                  <strong>{c.statement}</strong> {c.question}
                </p>
                <p className={ui.muted}>
                  {c.ifWrong ? `If this is wrong: ${c.ifWrong} ` : ''}
                  <LineLinks ids={c.lines} r={r} onLine={goToLine} />
                </p>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {more.length > 0 ? (
        <details className={own.more}>
          <summary>{counted(more.length, 'question')} that no line here answers</summary>
          <ul>
            {more.map((c) => (
              <li key={c.id}>
                <p>{c.question}</p>
                <p className={ui.muted}>{c.ifWrong}</p>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <details className={own.more}>
        <summary>What is left out</summary>
        <ul>
          {r.notCovered.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      </details>
    </>
  );
}

function LineLinks({ ids, r, onLine }: { ids: readonly string[]; r: Computed; onLine: (id: string) => void }) {
  return ids.map((id) => {
    const l = r.lines.find((x) => x.id === id);
    return l ? (
      <Fragment key={id}>
        <button type="button" className={ui.quiet} onClick={() => onLine(id)}>
          {lineName(l)}
        </button>{' '}
      </Fragment>
    ) : null;
  });
}

/** The answers behind something, each leading to its row, where its own source is. */
function Answers({ keys, groups, readOnly, onAnswer }: { keys: readonly string[]; groups: AnswerGroup[] | null; readOnly: boolean; onAnswer: (key: string) => void }) {
  return keys.length === 0 ? null : (
    <ul className={own.uses}>
      {keys.map((key) => {
        const a = answerOf(key, groups);
        const text = `${a.label}: ${groups ? (a.value ?? 'no answer') : 'could not be loaded'}`;
        return <li key={key}>{!groups || (a.value === null && readOnly) ? text : <button type="button" className={ui.quiet} onClick={() => onAnswer(key)}>{text}</button>}</li>;
      })}
    </ul>
  );
}

type LineProps = { line: TaxLine; r: Computed; groups: AnswerGroup[] | null; readOnly: boolean; open: boolean; onToggle: () => void; onLine: (id: string) => void; onAnswer: (key: string) => void };
function Line({ line, r, groups, readOnly, open, onToggle, onLine, onAnswer }: LineProps) {
  const mine = line.assumptions.flatMap((id) => r.toConfirm.find((c) => c.id === id) ?? []);
  const carried = line.restsOn.filter((id) => !line.assumptions.includes(id)).length;
  return (
    <>
      <tr id={`line-${line.id}`} tabIndex={-1} data-empty={line.value === null && !line.payers?.length ? '' : undefined}>
        <th scope="row" className={own.number}>
          {line.line}
        </th>
        <td>
          {line.label}
          <span className={own.why}>{line.rule ?? line.reason}</span>
          {mine.length > 0 ? (
            <span className={own.why}>
              <b>Assumes:</b> {mine.map((c) => c.statement).join(' ')}
            </span>
          ) : null}
          {line.payers?.map((p, i) => (
            <span key={i} className={own.payer}>
              <span>{p.payer ?? 'No name on file'}</span> <span>{dollars(p.amount)}</span>
            </span>
          ))}
        </td>
        <td className={own.amount}>{line.value !== null ? dollars(line.value) : line.payers?.length ? '' : 'Empty'}</td>
        <td className={styles.act}>
          <button type="button" className={ui.quiet} aria-expanded={open} onClick={onToggle}>
            Details<span className={ui.visuallyHidden}> of {lineName(line)}</span>
          </button>
        </td>
      </tr>
      {open ? (
        <tr className={own.detail}>
          <td colSpan={4}>
            <dl>
              {mine.length > 0 || carried > 0 ? (
                <div>
                  <dt>To confirm</dt>
                  <dd>
                    {mine.map((c) => (
                      <p key={c.id}>
                        {c.question} <span className={ui.muted}>If the assumption is wrong: {c.ifWrong}</span>
                      </p>
                    ))}
                    {carried > 0 ? <p>{counted(carried, mine.length > 0 ? 'more assumption' : 'assumption')} from the lines it uses.</p> : null}
                  </dd>
                </div>
              ) : null}
              {line.facts.length > 0 ? (
                <div>
                  <dt>Answers used</dt>
                  <dd>
                    <Answers keys={line.facts} groups={groups} readOnly={readOnly} onAnswer={onAnswer} />
                  </dd>
                </div>
              ) : null}
              {line.lines.length > 0 ? (
                <div>
                  <dt>Lines used</dt>
                  <dd>
                    <ul className={own.uses}>
                      {line.lines.flatMap((id) => r.lines.find((l) => l.id === id) ?? []).map((l) => (
                        <li key={l.id}>
                          <button type="button" className={ui.quiet} onClick={() => onLine(l.id)}>
                            {lineName(l)}: {l.value === null ? 'empty' : dollars(l.value)}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </dd>
                </div>
              ) : null}
              <div>
                <dt>Published in</dt>
                <dd>
                  <ul>
                    {publishedIn(line, r).map(({ source, section }) => (
                      <li key={`${source.id} ${section}`}>
                        <a href={source.url} target="_blank" rel="noreferrer">
                          {source.title}
                        </a>
                        , {section}
                      </li>
                    ))}
                  </ul>
                </dd>
              </div>
            </dl>
          </td>
        </tr>
      ) : null}
    </>
  );
}
