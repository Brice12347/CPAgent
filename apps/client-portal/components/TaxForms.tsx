'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { FILE_TYPES, documentTitle, failureOf, isBusy, isListed, notReadText, problemText, statusText } from '../lib/documents.ts';
import type { TaxDocument } from '../lib/documents.ts';
import type { InterviewState } from '../lib/types.ts';
import styles from './documents.module.css';
import { FormCheck } from './FormCheck.tsx';
import type { Documents } from './useDocuments.ts';
import { ui } from './ui.tsx';

type Props = {
  dialog: RefObject<HTMLDialogElement | null>;
  isOpen: boolean;
  docs: Documents;
  taxYear: number;
  collected: NonNullable<InterviewState['collected']>;
  /** After the interview is submitted, the client can look but not change anything. */
  readOnly: boolean;
  /** True when that happened while the sheet was open: it says so, instead of closing under the client's hands. */
  justClosed: boolean;
  dragging: boolean;
  /** The document to show, or null for the list. */
  shownId: string | null;
  onShow: (id: string | null) => void;
  /** The client decided a form. `more` is true while others of the same file wait for a decision. */
  onDecided: (accepted: boolean, more: boolean) => void;
  /** The client removed a file that was waiting for them. */
  onRemoved: () => void;
  /** Reads the answers again. */
  onRefresh: () => Promise<void>;
  onClose: () => void;
};

/**
 * The client's tax forms: add one, see how far it has got, and check what was read. It opens over
 * the page, so the conversation stays where it was.
 */
export function TaxForms({ dialog, isOpen, docs, taxYear, collected, readOnly, justClosed, dragging, shownId, onShow, onDecided, onRemoved, onRefresh, onClose }: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  // A file that has just been removed gives way to the list.
  const shownDoc = docs.list.find((d) => d.id === shownId && isListed(d));

  // What is on a file is read when it is first wanted, and again when the file has moved on.
  const wanted = docs.list.filter((d) => isListed(d) && (d.status === 'needs_review' || d.status === 'confirmed' || (d.status === 'failed' && d.reason === 'no_known_form')) && !docs.details.has(d.id)).map((d) => d.id);
  const asked = useRef(new Set<string>());
  useEffect(() => {
    // Opening the sheet gives files that failed to open another chance.
    if (!isOpen) return asked.current.clear();
    for (const id of wanted) {
      if (asked.current.has(id)) continue;
      asked.current.add(id);
      void docs.open(id);
    }
  }, [isOpen, wanted.join()]);

  // Keyboard and screen reader users start at the top of what has just been shown.
  useEffect(() => {
    if (isOpen) heading.current?.focus();
  }, [isOpen, shownDoc?.id]);

  return (
    <dialog
      ref={dialog}
      className={styles.panel}
      aria-labelledby="tax-forms-title"
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
    >
      <div className={styles.top}>
        {shownDoc ? (
          <button type="button" className={styles.link} onClick={() => onShow(null)}>
            All tax forms
          </button>
        ) : (
          <span />
        )}
        <button type="button" className={styles.link} onClick={() => dialog.current?.close()}>
          Close
        </button>
      </div>
      {isOpen ? (
        <div className={styles.body}>
          <h2 id="tax-forms-title" ref={heading} tabIndex={-1}>
            {shownDoc ? (shownDoc.status === 'needs_review' && !readOnly ? 'Check what we read' : 'What we read') : 'Your tax forms'}
          </h2>
          {justClosed ? (
            <p className={styles.justClosed} role="alert">
              Your answers have just gone to your CPA, so your forms can no longer be changed here. Your CPA will look at any you had not finished.
            </p>
          ) : null}
          {shownDoc ? (
            <Check doc={shownDoc} {...{ docs, taxYear, collected, readOnly, onDecided, onRemoved, onRefresh }} />
          ) : (
            <>
              {readOnly ? justClosed ? null : <p className={styles.lede}>Your answers are with your CPA now. You can look at your forms here, but no longer change them.</p> : <Add docs={docs} dragging={dragging} />}
              <List docs={docs} readOnly={readOnly} onShow={onShow} />
            </>
          )}
        </div>
      ) : null}
    </dialog>
  );
}

function Add({ docs, dragging }: { docs: Documents; dragging: boolean }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className={styles.add} data-dragging={dragging ? '' : undefined}>
      <p>Add a W-2, 1099-INT or 1099-DIV. We read it, and you check it.</p>
      <input
        ref={input}
        id={id}
        type="file"
        accept={FILE_TYPES.join()}
        multiple
        className={ui.visuallyHidden}
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          void docs.add([...(e.target.files ?? [])]);
          // So that the same file can be chosen again after a problem.
          e.target.value = '';
        }}
      />
      <button type="button" className={ui.primary} onClick={() => input.current?.click()}>
        <span className={styles.wide}>Choose files</span>
        <span className={styles.touch}>Take a photo or choose a file</span>
      </button>
      <p className={styles.small}>
        <span className={styles.wide}>You can also drop files on this page. </span>PDF, PNG or JPEG, up to 10 MB each.
      </p>
      <p className={styles.small}>Files are stored encrypted, and only your CPA can open them. The Social Security number on a form is not kept with what we read from it.</p>
    </div>
  );
}

function List({ docs, readOnly, onShow }: { docs: Documents; readOnly: boolean; onShow: (id: string) => void }) {
  const shown = docs.list.filter(isListed);
  if (docs.problem && shown.length === 0) {
    return (
      <div className={styles.trouble} role="alert">
        <p>{docs.problem === 'unauthenticated' || docs.problem === 'network' ? problemText(docs.problem) : 'We could not load your forms. Nothing is lost.'}</p>
        <button type="button" className={ui.quiet} onClick={() => void docs.look()}>
          Try again
        </button>
      </div>
    );
  }
  if (shown.length === 0 && docs.sending.length === 0) return readOnly && docs.loaded ? <p>You did not add any forms.</p> : null;
  return (
    <ul className={styles.list} aria-label="Files you added">
      {docs.sending.map((s) => (
        <li key={s.key}>
          <div className={styles.entry}>
            <strong>{s.type === 'application/pdf' ? 'PDF' : s.type.startsWith('image/') ? 'Photo' : 'File'}</strong>
            {s.problem ? (
              <p className={ui.error} role="alert">
                {problemText(s.problem)}
              </p>
            ) : (
              <p className={styles.quietLine} role="status">
                Being sent
              </p>
            )}
          </div>
          {s.problem ? (
            <button type="button" className={styles.link} onClick={() => docs.dismiss(s.key)}>
              Dismiss
            </button>
          ) : null}
        </li>
      ))}
      {shown.map((d) => (
        <Entry key={d.id} doc={d} docs={docs} readOnly={readOnly} onShow={() => onShow(d.id)} />
      ))}
    </ul>
  );
}

function Entry({ doc, docs, readOnly, onShow }: { doc: TaxDocument; docs: Documents; readOnly: boolean; onShow: () => void }) {
  const detail = docs.details.get(doc.id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const failure = doc.status === 'failed' ? failureOf(doc.reason) : null;
  const unused = doc.status === 'confirmed' && detail?.forms.every((f) => f.decision === 'rejected');
  const ready = doc.status === 'needs_review';

  async function retry() {
    setBusy(true);
    setError(await docs.retry(doc.id));
    setBusy(false);
  }

  return (
    <li data-waiting={ready && !readOnly ? '' : undefined}>
      <div className={styles.entry}>
        <strong>{documentTitle(doc, detail)}</strong>
        <p className={styles.quietLine} role={isBusy(doc) ? 'status' : undefined}>
          {unused ? 'Not used' : statusText(doc, readOnly)}
        </p>
        {failure ? <p>{readOnly ? 'Your CPA will see that it could not be read.' : failure.text}</p> : null}
        {isBusy(doc) && docs.stalled ? <p>This is taking longer than usual. You can carry on with the interview meanwhile.</p> : null}
        {doc.status === 'failed' && detail && detail.notRead.length > 0 ? <p>On it we saw: {detail.notRead.map(notReadText).join('; ')}. Your CPA will see that.</p> : null}
        {error ? (
          <p className={ui.error} role="alert">
            {error}
          </p>
        ) : null}
      </div>
      <div className={styles.actions}>
        {ready || doc.status === 'confirmed' ? (
          <button type="button" className={ready && !readOnly ? ui.primary : styles.link} onClick={onShow}>
            {ready && !readOnly ? 'Check it' : 'See it'}
            <span className={ui.visuallyHidden}> {documentTitle(doc, detail)}</span>
          </button>
        ) : null}
        {isBusy(doc) && docs.stalled ? (
          <button type="button" className={styles.link} onClick={docs.restart}>
            Look again
          </button>
        ) : null}
        {failure?.retry && !readOnly ? (
          <button type="button" className={styles.link} disabled={busy} onClick={() => void retry()}>
            Try again
          </button>
        ) : null}
        {doc.status === 'failed' && !readOnly ? <Remove doc={doc} docs={docs} /> : null}
      </div>
    </li>
  );
}

/** Asks once more, in place, because the file is deleted. */
function Remove({ doc, docs, onRemoved }: { doc: TaxDocument; docs: Documents; onRemoved?: () => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!asking) {
    return (
      <button type="button" className={styles.link} onClick={() => setAsking(true)}>
        Remove this file
      </button>
    );
  }
  return (
    <div className={styles.remove} role="group" aria-label="Remove this file">
      <p>The file will be deleted.</p>
      <div className={styles.buttons}>
        <button
          type="button"
          className={styles.danger}
          disabled={busy}
          autoFocus
          onClick={async () => {
            setBusy(true);
            const failed = await docs.remove(doc.id);
            setBusy(false);
            setError(failed);
            if (!failed) onRemoved?.();
          }}
        >
          {busy ? 'Removing' : 'Remove it'}
        </button>
        <button type="button" className={ui.quiet} disabled={busy} onClick={() => setAsking(false)}>
          Keep it
        </button>
      </div>
      {error ? (
        <p className={ui.error} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function Check({ doc, docs, taxYear, collected, readOnly, onDecided, onRemoved, onRefresh }: { doc: TaxDocument } & Pick<Props, 'docs' | 'taxYear' | 'collected' | 'readOnly' | 'onDecided' | 'onRemoved' | 'onRefresh'>) {
  const detail = docs.details.get(doc.id);
  const failed = docs.closed.get(doc.id);
  if (!detail && failed) {
    return (
      <div className={styles.trouble} role="alert">
        <p>{failed === 'unauthenticated' || failed === 'network' || failed === 'document_not_found' ? problemText(failed) : 'We could not open this form just now. Nothing is lost.'}</p>
        <button type="button" className={ui.quiet} onClick={() => void docs.open(doc.id)}>
          Try again
        </button>
      </div>
    );
  }
  if (!detail) return <p role="status">Opening the form</p>;
  const known = [...detail.forms, ...[...docs.details.values()].flatMap((d) => (d.id === doc.id ? [] : d.forms))];
  const recorded = detail.forms.some((f) => f.decision === 'accepted');
  const undecided = detail.forms.filter((f) => f.decision === null);

  return (
    <>
      {detail.forms.map((form) => (
        <FormCheck
          key={form.id}
          form={form}
          {...{ known, taxYear, collected, readOnly }}
          onRefresh={async () => {
            await Promise.all([docs.open(doc.id), onRefresh()]);
          }}
          onDecide={async (decision) => {
            const res = await docs.decide(doc.id, decision);
            if (res.ok) onDecided(decision.decision === 'accept', undecided.some((f) => f.id !== form.id));
            // The answers have moved on: show what they are now.
            else if (res.status409) void onRefresh();
            return res;
          }}
        />
      ))}
      {detail.notRead.length > 0 ? (
        <section className={styles.notRead}>
          <h3>Also on this paper</h3>
          <p>CPAgent does not record these. Your CPA will see them and decide what they mean for your return.</p>
          <ul>
            {detail.notRead.map((n, i) => (
              <li key={i}>{notReadText(n)}</li>
            ))}
          </ul>
        </section>
      ) : null}
      {readOnly || recorded ? null : <Remove doc={doc} docs={docs} onRemoved={onRemoved} />}
    </>
  );
}
