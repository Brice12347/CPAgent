'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { activeFacts, answerGroups, loaded, missingAnswers } from '../lib/answers.ts';
import { attentionOf, missingParts } from '@cpagent/findings/attention.ts';
import { stageName } from '../lib/moves.ts';
import type { CaseFile, Evidence } from '../lib/types.ts';
import { AnswerTable } from './AnswerTable.tsx';
import { AttentionList } from './AttentionList.tsx';
import { ComputedReturn } from './ComputedReturn.tsx';
import styles from './case.module.css';
import { ConsentCard } from './ConsentCard.tsx';
import { EvidencePanel } from './EvidencePanel.tsx';
import { FilledForms } from './FilledForms.tsx';
import { Moves } from './Moves.tsx';
import { PrivateDetails } from './PrivateDetails.tsx';
import { NotLoaded, When, ui } from './ui.tsx';

/** What the evidence panel is showing. `n` makes asking for the same place twice count. */
export type Shown = { evidence: Evidence; n: number } | null;

/**
 * One return. The record is on the left: what needs attention, the answers, the private details.
 * The evidence is on the right: the conversation and the tax forms, with the messages to the client. Every source on the left leads
 * to its place on the right.
 */
export function CaseView({ file, showMessages, now }: { file: CaseFile; /** The CPA came for the messages. */ showMessages: boolean; now: string }) {
  const { case: kase, client, interview, facts, documents } = file;
  const [shown, setShown] = useState<Shown>(null);
  /** The answer that is open for changing, by key. */
  const [editing, setEditing] = useState<string | null>(null);
  /** The private detail that was asked for from the attention list. `n` makes asking twice count. */
  const [wanted, setWanted] = useState<{ key: string; n: number } | null>(null);
  const cameFrom = useRef<HTMLElement | null>(null);
  const readOnly = kase.status === 'closed';
  const name = client.ok ? client.data.displayName : 'Client';

  const messages = interview.ok ? interview.data.messages : [];
  const collected = interview.ok ? (interview.data.collected ?? []) : [];
  const details = useMemo(() => (documents.ok ? loaded(documents.data) : []), [documents]);
  const attention = attentionOf(file, new Date(now));
  const gaps = missingParts(file);
  const allFacts = facts.ok ? facts.data : [];
  const groups = answerGroups(collected, allFacts, messages, details);

  function show(evidence: Evidence, from: HTMLElement) {
    cameFrom.current = from;
    setShown((s) => ({ evidence, n: (s?.n ?? 0) + 1 }));
  }
  /** Opens an answer for changing and takes the reader there. */
  function edit(key: string) {
    if (key === editing) goToEdit(key);
    else setEditing(key);
  }
  function goToEdit(key: string) {
    const row = document.getElementById(`answer-${key}`);
    row?.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    document.getElementById(`value-${key}`)?.focus({ preventScroll: true });
  }
  /** Takes the reader from the computed return to an answer it uses, or to the field for one that is missing. */
  function goToAnswer(key: string) {
    const row = document.getElementById(`answer-${key}`);
    if (!row) return edit(key);
    row.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    row.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (editing) goToEdit(editing);
  }, [editing]);

  return (
    <div className={styles.page}>
      <p className={styles.crumb}>
        <Link href="/">All clients</Link>
      </p>
      <Moves kase={kase} clientName={name}>
        <h1 id="case-title" tabIndex={-1} className={ui.name}>
          {name}
        </h1>
        <p role="status">
          {kase.taxYear} return. <strong>{stageName[kase.status]}</strong> since <When iso={kase.updatedAt} />
          {client.ok ? <span className={ui.muted}> {client.data.email}</span> : null}
        </p>
        {!client.ok ? <NotLoaded what="The client's name" error={client.error} /> : null}
      </Moves>
      <nav className={styles.places} aria-label="In this return">
        <a href="#attention">Needs your attention</a>
        <a href="#computed">Computed return</a>
        <a href="#forms">Filled IRS forms</a>
        <a href="#answers">Answers</a>
        <a href="#private">Private details</a>
        <a href="#consent">Consent</a>
        <a href="#evidence" className={styles.below}>
          Conversation, tax forms and messages
        </a>
        {kase.status === 'open' || kase.status === 'interviewing' ? null : <Link href={`/cases/${kase.id}/summary`}>Detailed summary to read or print</Link>}
      </nav>

      <div className={styles.columns}>
        <div className={styles.record}>
          <AttentionList items={attention} gaps={gaps} status={kase.status} readOnly={readOnly} onShow={show} onFill={edit} onEnter={(key) => setWanted((w) => ({ key, n: (w?.n ?? 0) + 1 }))} />

          <ComputedReturn computed={file.computed} taxYear={kase.taxYear} status={kase.status} groups={facts.ok ? groups : null} decisions={attention.filter((a) => a.group === 'decide' && a.evidence?.type === 'document').length} readOnly={readOnly} onAnswer={goToAnswer} />
          <FilledForms caseId={kase.id} forms={file.forms} taxYear={kase.taxYear} />

          <section id="answers" aria-labelledby="answers-title" className={styles.section}>
            <h2 id="answers-title" tabIndex={-1} className={ui.title}>
              Answers
            </h2>
            {!facts.ok ? <NotLoaded what="The answers" error={facts.error} /> : null}
            {facts.ok && !interview.ok ? <NotLoaded what="The order of the answers and the conversation" error={interview.error} /> : null}
            {facts.ok ? <AnswerTable caseId={kase.id} groups={groups} missing={missingAnswers(allFacts)} readOnly={readOnly} editing={editing} onEdit={setEditing} onShow={show} /> : null}
          </section>

          <PrivateDetails caseId={kase.id} identifiers={file.identifiers} facts={facts.ok ? activeFacts(allFacts) : null} readOnly={readOnly} wanted={wanted} />
          <ConsentCard consents={file.consents} active={file.consentText} now={now} />
        </div>

        <EvidencePanel caseFile={file} startWithMessages={showMessages} collected={collected} shown={shown} readOnly={readOnly} clientName={name} onBack={() => cameFrom.current?.focus()} />
      </div>
    </div>
  );
}
