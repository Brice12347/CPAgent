'use client';

import type { interview } from '@cpagent/contracts';
import { post } from '@cpagent/web-kit/client.ts';
import { ACCOUNT_TYPES, identifierPlaceholders, kindOf, privateField } from '@cpagent/web-kit/identifiers.ts';
import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { privateRows } from '../lib/private.ts';
import type { PrivateRow } from '../lib/private.ts';
import type { Identifier, Part } from '../lib/types.ts';
import { detailName, problemText, readable } from '../lib/wording.ts';
import styles from './case.module.css';
import { NotLoaded, Problem, focusOn, ui, useKeepFocus, useOpener } from './ui.tsx';
import { useSend } from './useSend.ts';

/** How long a revealed value stays on the page. */
const MINUTES = 2;
const SECONDS = MINUTES * 60;
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

type Open = { key: string; doing: 'show' | 'enter' };
type Props = {
  caseId: string;
  identifiers: Part<Identifier[]>;
  /** The active answers, which say what this return needs. Null when they could not be loaded. */
  facts: interview.FactMap | null;
  readOnly: boolean;
  /** Asked for from the attention list. */
  wanted: { key: string; n: number } | null;
};

export function PrivateDetails({ caseId, identifiers, facts, readOnly, wanted }: Props) {
  /** Only one is ever open: opening the next hides the last. */
  const [open, setOpen] = useState<Open | null>(null);
  const [saved, setSaved] = useState('');
  /** The line it was about is a new one now, so it is said here. */
  const [changed, setChanged] = useState<string | null>(null);
  const rows = identifiers.ok ? privateRows(identifiers.data, facts) : [];
  useEffect(() => {
    if (wanted) setOpen({ key: wanted.key, doing: 'enter' });
  }, [wanted]);
  useEffect(() => {
    if (!wanted || open?.key !== wanted.key) return;
    document.getElementById(`private-${wanted.key}`)?.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    document.getElementById('private-entry')?.focus({ preventScroll: true });
  }, [wanted, open]);

  return (
    <section id="private" aria-labelledby="private-title" className={styles.section}>
      <h2 id="private-title" tabIndex={-1} className={ui.title}>
        Private details
      </h2>
      {!identifiers.ok ? <NotLoaded what="The private details" error={identifiers.error} /> : null}
      {identifiers.ok && facts === null ? <p className={ui.notLoaded}>Whether one is still missing cannot be said, because the answers could not be loaded.</p> : null}
      {identifiers.ok && identifiers.data.length === 0 ? <p>None has been entered yet.</p> : null}
      {identifiers.ok && identifiers.data.length > 0 ? (
        <p className={ui.muted}>Kept in an encrypted vault. To see one, say why. The audit log records that you looked, when, and your reason. It also records who entered each one, which this page does not show.</p>
      ) : null}
      <p role="status" className={saved ? styles.savedNote : undefined}>
        {saved}
      </p>
      <Problem>{changed}</Problem>
      {rows.length > 0 ? (
        <ul className={styles.details}>
          {rows.map((r) => {
            const doing = open?.key === r.key ? open.doing : null;
            const entry = (
              <EnterDetail
                caseId={caseId}
                row={r}
                onClose={() => setOpen(null)}
                onSaved={(name, masked) => {
                  setSaved(`${name}: saved. On file now: ${masked}`);
                  setOpen(null);
                  focusOn('private-title');
                }}
                onChanged={(text) => {
                  setChanged(text);
                  setOpen(null);
                  focusOn('private-title');
                }}
              />
            );
            const change = (doing: Open['doing'] | null) => {
              setSaved('');
              setChanged(null);
              setOpen(doing && { key: r.key, doing });
            };
            return r.detail ? (
              <Detail key={r.key} detail={r.detail} open={doing === 'show'} onOpen={(yes) => change(yes ? 'show' : null)} replacing={doing === 'enter'} onReplace={readOnly ? null : (yes) => change(yes ? 'enter' : null)} entry={entry} />
            ) : (
              <Missing key={r.key} row={r} entering={doing === 'enter'} onEnter={readOnly ? null : (yes) => change(yes ? 'enter' : null)} entry={entry} />
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}

function Missing({ row, entering, onEnter, entry }: { row: PrivateRow; entering: boolean; onEnter: ((yes: boolean) => void) | null; entry: ReactNode }) {
  const opener = useOpener(entering);
  return (
    <li id={`private-${row.key}`}>
      <span className={styles.detailName}>{row.name}</span>
      <span className={styles.notEntered}>Not entered</span>
      <span className={styles.act}>
        {onEnter ? (
          <button ref={opener} type="button" className={ui.quiet} aria-expanded={entering} onClick={() => onEnter(!entering)}>
            Enter<span className={ui.visuallyHidden}> {row.name}</span>
          </button>
        ) : null}
      </span>
      {entering ? entry : null}
    </li>
  );
}

/**
 * One private detail. A revealed value lives only in this component's memory: it is not in the
 * page's address, storage or logs, and it goes after two minutes, when the page is left, or when
 * another one is opened.
 */
function Detail({ detail, open, onOpen, replacing, onReplace, entry }: { detail: Identifier; open: boolean; onOpen: (open: boolean) => void; replacing: boolean; onReplace: ((yes: boolean) => void) | null; entry: ReactNode }) {
  const id = useId();
  const name = detailName(detail.kind, detail.subject);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [value, setValue] = useState<string | null>(null);
  const [left, setLeft] = useState(SECONDS);

  function hide() {
    setValue(null);
    setReason('');
    setError(null);
    onOpen(false);
  }
  const opener = useOpener(open);
  const replaceOpener = useOpener(replacing);
  const keepFocus = useKeepFocus(busy);
  const isOpen = useRef(open);
  useEffect(() => {
    isOpen.current = open;
    if (!open) setValue(null);
  }, [open]);
  useEffect(() => {
    if (value === null) return;
    const until = Date.now() + SECONDS * 1000;
    setLeft(SECONDS);
    const timer = setInterval(() => {
      const rest = Math.ceil((until - Date.now()) / 1000);
      if (rest <= 0) hide();
      else setLeft(rest);
    }, 500);
    const away = () => document.hidden && hide();
    document.addEventListener('visibilitychange', away);
    window.addEventListener('pagehide', hide);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', away);
      window.removeEventListener('pagehide', hide);
    };
  }, [value]);

  async function reveal(e: FormEvent) {
    e.preventDefault();
    keepFocus();
    setBusy(true);
    setError(null);
    const res = await post<{ value: string }>(`/api/identifiers/${detail.id}/reveal`, { reason: reason.trim() });
    setBusy(false);
    // Another one was opened, or the page was left, while the vault was answering: then it stays hidden.
    if (!isOpen.current) return;
    if (document.hidden) return hide();
    if (res.ok) setValue(readable(detail.kind, res.data.value));
    else setError(problemText(res.error));
  }

  return (
    <li>
      <span className={styles.detailName}>{name}</span>
      <span className={styles.value}>{value === null ? detail.masked : <span className={styles.revealed}>{value}</span>}</span>
      <span className={styles.act}>
        {/* Checking or savings is shown as it is: there is nothing more to see. */}
        {detail.kind === 'bank_account_type' ? null : value !== null ? (
          <button type="button" className={ui.quiet} autoFocus onClick={hide}>
            Hide<span className={ui.visuallyHidden}> {name}</span>
          </button>
        ) : (
          <button ref={opener} type="button" className={ui.quiet} aria-expanded={open} onClick={() => (open ? hide() : onOpen(true))}>
            Show<span className={ui.visuallyHidden}> {name}</span>
          </button>
        )}
        {onReplace && value === null ? (
          <button ref={replaceOpener} type="button" className={ui.quiet} aria-expanded={replacing} onClick={() => onReplace(!replacing)}>
            Replace<span className={ui.visuallyHidden}> {name}</span>
          </button>
        ) : null}
      </span>
      {value !== null ? (
        <p className={styles.detailMore}>
          <span role="status">Shown for {MINUTES} minutes.</span> <span aria-hidden="true">Hides in {clock(left)}.</span>
        </p>
      ) : open ? (
        <form className={styles.detailMore} onSubmit={reveal} aria-label={`Show ${name}`}>
          <label className={ui.field}>
            Why you need it
            <input className={ui.input} value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} maxLength={200} autoFocus disabled={busy} autoComplete="off" aria-describedby={`${id}-reason`} data-gramm="false" data-enable-grammarly="false" />
            <span id={`${id}-reason`} className={ui.muted}>
              For example “Entering it in the return”. Do not write the number itself here: the reason is kept.
            </span>
          </label>
          <Problem>{error}</Problem>
          <div className={ui.buttons}>
            <button type="submit" className={ui.primary} disabled={busy || reason.trim().length < 3}>
              {busy ? 'Recording and opening' : `Show it for ${MINUTES} minutes`}
            </button>
            <button type="button" className={ui.quiet} disabled={busy} onClick={hide}>
              Cancel
            </button>
          </div>
        </form>
      ) : null}
      {replacing ? entry : null}
    </li>
  );
}

/**
 * Enters a detail that is missing, or a new one in the place of a wrong one. The value lives in
 * this field only: it leaves the field as it is sent, goes to the vault, and does not come back.
 */
function EnterDetail({ caseId, row, onClose, onSaved, onChanged }: { caseId: string; row: PrivateRow; onClose: () => void; onSaved: (name: string, masked: string) => void; /** Something else is on file than what the page showed. */ onChanged: (text: string) => void }) {
  const id = useId();
  const { send, busy, error, setError } = useSend();
  const [value, setValue] = useState('');
  /** Replacing is asked about before there is a field. */
  const [agreed, setAgreed] = useState(row.detail === null);
  const isDate = row.kind === 'date_of_birth';

  async function submit(e: FormEvent) {
    e.preventDefault();
    const typed = value.trim();
    if (!typed || busy) return;
    setValue('');
    const kind = kindOf(row.kind === 'itin' ? 'ssn' : row.kind, typed);
    const res = await send<{ masked: string }>(`/api/cases/${caseId}/identifiers`, { kind, subject: row.subject, value: typed, replaces: row.detail?.id ?? null });
    if (res.ok) onSaved(detailName(kind, row.subject), res.data.masked);
    else if (res.error === 'identifier_changed') onChanged(problemText(res.error));
    // The answer was lost, not necessarily the value.
    else if (res.status === 0 || res.status >= 500) setError('CPAgent could not confirm that this was saved. Reload the page to check before you enter it again.');
  }

  if (!agreed) {
    return (
      <div className={styles.detailMore} role="group" aria-label={`Replace ${row.name}`}>
        <p>
          <strong>The value on file, {row.detail!.masked}, is no longer used once you save a new one.</strong> You cannot bring it back here.
        </p>
        <div className={ui.buttons}>
          <button type="button" className={ui.primary} autoFocus onClick={() => setAgreed(true)}>
            Enter a new one
          </button>
          <button type="button" className={ui.quiet} onClick={onClose}>
            Keep it
          </button>
        </div>
      </div>
    );
  }
  const described = `${id}-note${error ? ` ${id}-error` : ''}`;
  return (
    <form className={styles.detailMore} onSubmit={submit} noValidate autoComplete="off" aria-label={`${row.detail ? 'Replace' : 'Enter'} ${row.name}`}>
      {row.kind === 'bank_account_type' ? (
        <fieldset className={styles.accountType} aria-describedby={described} disabled={busy}>
          <legend>{row.name}</legend>
          {ACCOUNT_TYPES.map((t, i) => (
            <label key={t.value} className={ui.option}>
              <input id={i === 0 ? 'private-entry' : undefined} type="radio" name={`${id}-type`} checked={value === t.value} autoFocus={i === 0} onChange={() => setValue(t.value)} />
              {t.label}
            </label>
          ))}
        </fieldset>
      ) : (
        <label className={ui.field}>
          {row.detail ? `New value for ${row.name}` : row.name}
          <input
            id="private-entry"
            className={`${ui.input} ${styles.entry}`}
            type={isDate ? 'date' : 'text'}
            inputMode={isDate ? undefined : 'numeric'}
            min={isDate ? '1900-01-01' : undefined}
            max={isDate ? new Date().toISOString().slice(0, 10) : undefined}
            placeholder={identifierPlaceholders[row.kind]}
            {...privateField}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            autoFocus
            disabled={busy}
            aria-invalid={error ? true : undefined}
            aria-describedby={described}
          />
        </label>
      )}
      <div id={`${id}-error`}>
        <Problem>{error}</Problem>
      </div>
      <p id={`${id}-note`} className={ui.muted}>
        It goes into the encrypted vault, and this page shows only the masked form. The audit log records that you entered it, and when, but not the value.
      </p>
      <div className={ui.buttons}>
        <button type="submit" className={ui.primary} disabled={busy || !value.trim()}>
          {busy ? 'Saving' : row.detail ? 'Save and replace' : 'Save'}
        </button>
        <button type="button" className={ui.quiet} disabled={busy} onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}
