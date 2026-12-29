'use client';

import { isBusy, notReadText } from '@cpagent/web-kit/forms.ts';
import { useEffect, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { failureText } from '../lib/attention.ts';
import type { CaseFile, Collected, DocumentEntry, TaxForm } from '../lib/types.ts';
import { documentStatus, documentTitle } from '../lib/wording.ts';
import type { Shown } from './CaseView.tsx';
import styles from './evidence.module.css';
import { FormReview } from './FormReview.tsx';
import { NotLoaded, Problem, When, focusOn, ui, useOpener } from './ui.tsx';
import { useSend } from './useSend.ts';

type Props = { caseFile: CaseFile; collected: Collected[]; shown: Shown; readOnly: boolean; clientName: string; /** Takes the reader back to the source they came from. */ onBack: () => void };
type Tab = 'chat' | 'forms';

/** The evidence for the record beside it: what the client said, and the papers they added. */
export function EvidencePanel({ caseFile, collected, shown, readOnly, clientName, onBack }: Props) {
  const { interview, documents } = caseFile;
  const waiting = documents.ok && documents.data.some((d) => d.doc.status === 'needs_review');
  const [tab, setTab] = useState<Tab>(waiting ? 'forms' : 'chat');
  const [marked, setMarked] = useState<string | null>(null);

  // A source was followed: open its tab, bring the place into view, mark it and move the focus there.
  useEffect(() => {
    if (!shown) return;
    const { evidence } = shown;
    setTab(evidence.type === 'message' ? 'chat' : 'forms');
    const wanted = evidence.type === 'message' ? [`message-${evidence.id}`] : [evidence.itemId && `item-${evidence.itemId}`, evidence.formId && `form-${evidence.formId}`, `document-${evidence.documentId}`];
    const frame = requestAnimationFrame(() => {
      const target = wanted.map((w) => (w ? document.getElementById(w) : null)).find((el) => el);
      if (!target) return;
      setMarked(target.id);
      target.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      target.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [shown]);

  const tabs: Array<{ id: Tab; label: string }> = [
    { id: 'chat', label: 'Conversation' },
    { id: 'forms', label: documents.ok ? `Tax forms (${documents.data.filter((d) => d.doc.status !== 'rejected').length})` : 'Tax forms' },
  ];
  function onKey(e: KeyboardEvent) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const next = tab === 'chat' ? 'forms' : 'chat';
    setTab(next);
    document.getElementById(`tab-${next}`)?.focus();
  }

  return (
    <aside id="evidence" className={styles.panel} aria-label="Evidence">
      <div className={styles.top}>
        <div className={styles.tabs} role="tablist" aria-label="Evidence" onKeyDown={onKey}>
          {tabs.map((t) => (
            <button key={t.id} id={`tab-${t.id}`} type="button" role="tab" aria-selected={tab === t.id} aria-controls={`panel-${t.id}`} tabIndex={tab === t.id ? 0 : -1} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
        {marked ? (
          <button
            type="button"
            className={ui.quiet}
            onClick={() => {
              setMarked(null);
              onBack();
            }}
          >
            Back to the source
          </button>
        ) : null}
      </div>
      <div className={styles.scroll}>
        <div id="panel-chat" role="tabpanel" aria-labelledby="tab-chat" hidden={tab !== 'chat'}>
          {!interview.ok ? <NotLoaded what="The conversation" error={interview.error} /> : null}
          {interview.ok && interview.data.messages.length === 0 ? <p>The client has not started the interview.</p> : null}
          {interview.ok ? (
            <ol className={styles.chat}>
              {interview.data.messages.map((m) => (
                <li key={m.id} id={`message-${m.id}`} tabIndex={-1} data-role={m.role} data-marked={marked === `message-${m.id}` ? '' : undefined}>
                  <p className={styles.speaker}>
                    {m.role === 'client' ? clientName : 'CPAgent'} <When iso={m.createdAt} time />
                  </p>
                  <p className={styles.said}>{m.text}</p>
                </li>
              ))}
            </ol>
          ) : null}
        </div>
        <div id="panel-forms" role="tabpanel" aria-labelledby="tab-forms" hidden={tab !== 'forms'}>
          {!documents.ok ? <NotLoaded what="The tax forms" error={documents.error} /> : null}
          {documents.ok && documents.data.length === 0 ? <p>The client has not added any tax forms.</p> : null}
          {documents.ok ? documents.data.map((entry) => <PaperCard key={entry.doc.id} entry={entry} all={documents.data} collected={collected} taxYear={caseFile.case.taxYear} readOnly={readOnly} marked={marked} />) : null}
        </div>
      </div>
    </aside>
  );
}

/**
 * Renews the sign-in before the file is asked for. With one that has run out, Clerk would lead the
 * new tab over its own site first, and the file opens only from a link on this one.
 */
function renewSignIn() {
  const { Clerk } = window as { Clerk?: { session?: { getToken(o: { skipCache: boolean }): Promise<unknown> } | null } };
  // If it fails, the tab says what to do.
  Clerk?.session?.getToken({ skipCache: true }).catch(() => {});
}

/** React focuses only form controls by itself. */
const focusLink = (link: HTMLAnchorElement | null) => link?.focus();

function PaperCard({ entry, all, collected, taxYear, readOnly, marked }: { entry: DocumentEntry; all: DocumentEntry[]; collected: Collected[]; taxYear: number; readOnly: boolean; marked: string | null }) {
  const { doc, detail } = entry;
  const { send, busy, error } = useSend();
  const [removing, setRemoving] = useState(false);
  const [warned, setWarned] = useState(false);
  const fileOpener = useOpener(warned);
  const removeOpener = useOpener(removing);
  const known: TaxForm[] = all.flatMap((d) => (d.detail.ok ? d.detail.data.forms : []));
  const gone = doc.status === 'rejected';
  const scanned = !gone && !isBusy(doc);
  const inUse = detail.ok && detail.data.forms.some((f) => f.items.some((i) => i.status === 'recorded'));

  async function act(what: 'retry' | 'reject') {
    const res = await send(`/api/documents/${doc.id}/${what}`, {});
    if (!res.ok) return;
    setRemoving(false);
    focusOn(`document-${doc.id}`);
  }
  return (
    <article className={styles.paper} id={`document-${doc.id}`} tabIndex={-1} aria-label={documentTitle(doc, detail.ok ? detail.data : undefined)} data-marked={marked === `document-${doc.id}` ? '' : undefined}>
      <header>
        <h3>{documentTitle(doc, detail.ok ? detail.data : undefined)}</h3>
        <p className={ui.muted}>
          {documentStatus(doc)}. Added <When iso={doc.createdAt} time />
        </p>
        {doc.status === 'failed' ? <p>{failureText(doc.reason)}</p> : null}
      </header>
      {scanned ? (
        <div className={styles.file}>
          {warned ? (
            <div role="group" aria-label="Open the original file">
              <p>
                <strong>The file shows the client&apos;s Social Security number.</strong> It opens in a new tab, and the audit log records it. CPAgent keeps no copy on this computer. Close the tab when you are done, and mind who can see your screen.
              </p>
              <div className={ui.buttons}>
                {/* A plain link in its own tab: the file never becomes part of this page. */}
                <a className={ui.secondary} href={`/api/documents/${doc.id}/file`} target="_blank" rel="noopener noreferrer" ref={focusLink} onClick={() => setTimeout(() => setWarned(false), 0)}>
                  Open the file
                </a>
                <button type="button" className={ui.quiet} onClick={() => setWarned(false)}>
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button
              ref={fileOpener}
              type="button"
              className={ui.quiet}
              onClick={() => {
                renewSignIn();
                setWarned(true);
              }}
            >
              Open the original file
            </button>
          )}
        </div>
      ) : null}

      {!detail.ok ? <NotLoaded what="What was read from this file" error={detail.error} /> : null}
      {detail.ok && !gone ? detail.data.forms.map((f) => <FormReview key={f.id} titled={detail.data.forms.length === 1} documentId={doc.id} form={f} known={known} collected={collected} taxYear={taxYear} open={(doc.status === 'needs_review' || doc.status === 'confirmed') && !readOnly} marked={marked} />) : null}
      {detail.ok && !gone && detail.data.notRead.length > 0 ? (
        <div className={styles.notRead}>
          <h4>On the paper, but not read</h4>
          <ul>
            {detail.data.notRead.map((n, i) => (
              <li key={i}>
                {notReadText(n)}
                {n.page ? `, page ${n.page}` : ''}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {!readOnly && !gone && !isBusy(doc) && !inUse ? (
        <div className={ui.buttons}>
          {doc.status === 'failed' ? (
            <button type="button" className={ui.quiet} disabled={busy} onClick={() => void act('retry')}>
              Read it again
            </button>
          ) : null}
          {removing ? (
            <span className={styles.removing} role="group" aria-label="Remove this file">
              <span>The file will be deleted for good.</span>
              <button type="button" className={ui.danger} autoFocus disabled={busy} onClick={() => void act('reject')}>
                {busy ? 'Removing' : 'Remove it'}
              </button>
              <button type="button" className={ui.quiet} disabled={busy} onClick={() => setRemoving(false)}>
                Keep it
              </button>
            </span>
          ) : (
            <button ref={removeOpener} type="button" className={ui.quiet} onClick={() => setRemoving(true)}>
              Remove this file
            </button>
          )}
        </div>
      ) : null}
      <Problem>{error}</Problem>
    </article>
  );
}
