'use client';

import { isBusy, notReadText } from '@cpagent/web-kit/forms.ts';
import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { useMessages } from '@cpagent/web-kit/useMessages.ts';
import { failureText } from '@cpagent/findings/attention.ts';
import type { CaseFile, Collected, DocumentEntry, TaxForm } from '../lib/types.ts';
import { documentStatus, documentTitle } from '../lib/wording.ts';
import type { Shown } from './CaseView.tsx';
import styles from './evidence.module.css';
import { FormReview } from './FormReview.tsx';
import { Messages } from './Messages.tsx';
import { PrivateFile } from './PrivateFile.tsx';
import { NotLoaded, Problem, When, focusOn, ui, useOpener } from './ui.tsx';
import { useSend } from './useSend.ts';

type Props = { caseFile: CaseFile; startWithMessages: boolean; collected: Collected[]; shown: Shown; readOnly: boolean; clientName: string; /** Takes the reader back to the source they came from. */ onBack: () => void };
type Tab = 'chat' | 'forms' | 'messages';

/** The evidence for the record beside it: what the client said, and the papers they added. The CPA writes to the client here too. */
export function EvidencePanel({ caseFile, startWithMessages, collected, shown, readOnly, clientName, onBack }: Props) {
  const { interview, documents } = caseFile;
  const waiting = documents.ok && documents.data.some((d) => d.doc.status === 'needs_review');
  const [tab, setTab] = useState<Tab>(startWithMessages ? 'messages' : waiting ? 'forms' : 'chat');
  // On narrow screens the panel is below the record. A message counts as read only when it can be seen.
  const inView = useInView('panel-messages');
  const reading = tab === 'messages' && inView;
  const messages = useMessages(caseFile.case.id, 'cpa', reading);
  const scroll = useRef<HTMLDivElement>(null);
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
    { id: 'messages', label: messages.unread > 0 && !reading ? `Messages (${messages.unread} new)` : 'Messages' },
  ];
  function onKey(e: KeyboardEvent) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const at = tabs.findIndex((t) => t.id === tab) + (e.key === 'ArrowRight' ? 1 : -1);
    const next = tabs.at(at % tabs.length)!.id;
    setTab(next);
    document.getElementById(`tab-${next}`)?.focus();
  }

  return (
    <aside id="evidence" className={styles.panel} aria-label="Evidence and messages">
      <div className={styles.top}>
        <div className={styles.tabs} role="tablist" aria-label="Evidence and messages" onKeyDown={onKey}>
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
      <div className={styles.scroll} ref={scroll}>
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
        <div id="panel-messages" role="tabpanel" aria-labelledby="tab-messages" hidden={tab !== 'messages'}>
          <Messages messages={messages} shown={tab === 'messages'} scroller={scroll} clientName={clientName} readOnly={readOnly} />
        </div>
      </div>
    </aside>
  );
}

/** Whether an element, which is always on the page, can be seen: not hidden, and not scrolled away. */
function useInView(id: string): boolean {
  const [inView, setInView] = useState(false);
  useEffect(() => {
    // The bar covers the top of the page.
    const observer = new IntersectionObserver((seen) => setInView(seen.at(-1)!.isIntersecting), { rootMargin: '-60px 0px -60px 0px' });
    observer.observe(document.getElementById(id)!);
    return () => observer.disconnect();
  }, [id]);
  return inView;
}

function PaperCard({ entry, all, collected, taxYear, readOnly, marked }: { entry: DocumentEntry; all: DocumentEntry[]; collected: Collected[]; taxYear: number; readOnly: boolean; marked: string | null }) {
  const { doc, detail } = entry;
  const { send, busy, error } = useSend();
  const [removing, setRemoving] = useState(false);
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
          <PrivateFile href={`/api/documents/${doc.id}/file`} label="Open the original file" action="Open the file">
            <strong>The file shows the client&apos;s Social Security number.</strong> It opens in a new tab, and the audit log records it. CPAgent keeps no copy on this computer. Close the tab when you are done, and mind who can see your screen.
          </PrivateFile>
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
