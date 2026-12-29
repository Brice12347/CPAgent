'use client';

import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import type { ConsentText, Part } from '../lib/types.ts';
import { NotLoaded, Problem, When, focusOn, ui } from './ui.tsx';
import { useSend } from './useSend.ts';
import styles from './wording.module.css';

export function Wording({ text }: { text: Part<ConsentText | null> }) {
  const [writing, setWriting] = useState(false);
  const active = text.ok ? text.data : null;
  return (
    <div className={styles.page}>
      <div className={styles.head}>
        <h1 id="wording-title" tabIndex={-1} className={ui.name}>
          Consent wording
        </h1>
        {text.ok && !writing ? (
          <button type="button" className={ui.primary} onClick={() => setWriting(true)}>
            {active ? 'Publish a new version' : 'Add the wording'}
          </button>
        ) : null}
      </div>
      <p className={styles.lede}>Every client signs this before the interview, because Section 7216 asks for their consent before their tax information is used. The wording comes from your attorney.</p>
      {!text.ok ? <NotLoaded what="The wording" error={text.error} /> : null}
      {writing ? (
        <Publish
          active={active}
          onDone={() => {
            setWriting(false);
            focusOn('wording-title');
          }}
        />
      ) : null}
      {text.ok && !active && !writing ? <p className={ui.waiting}>There is no wording yet, so no client can sign or start.</p> : null}
      {active ? (
        <article className={`${ui.paper} ${styles.text}`} aria-labelledby="active-wording">
          <p className={ui.muted}>
            Version {active.version}, active since <When iso={active.createdAt} />. A signature lasts {active.durationDays} days.
          </p>
          <p className={active.approvedByCounsel ? styles.approved : ui.waiting}>{active.approvedByCounsel ? 'Marked as approved by counsel.' : 'A draft: not approved by counsel. Interviews with real clients cannot start with it.'}</p>
          <h2 id="active-wording" className={styles.title}>
            {active.title}
          </h2>
          {active.body.split(/\n{2,}/).map((p, i) => (
            <p key={i} className={styles.para}>
              {p}
            </p>
          ))}
        </article>
      ) : null}
    </div>
  );
}

function Publish({ active, onDone }: { active: ConsentText | null; onDone: () => void }) {
  const id = useId();
  const { send, busy, error } = useSend();
  const [version, setVersion] = useState('');
  const [title, setTitle] = useState(active?.title ?? '');
  const [body, setBody] = useState('');
  const [days, setDays] = useState('365');
  // Neither is chosen for the CPA.
  const [approved, setApproved] = useState<boolean | null>(null);
  const [aware, setAware] = useState(false);
  const ready = version.trim() && title.trim() && body.trim() && /^\d+$/.test(days) && approved !== null && (aware || !active);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (approved === null) return;
    const res = await send('/api/consent-texts', { version: version.trim(), title: title.trim(), body: body.trim(), durationDays: Number(days), approvedByCounsel: approved });
    if (res.ok) onDone();
  }
  return (
    <form className={`${ui.paper} ${styles.form}`} onSubmit={submit} aria-label="New consent wording">
      <div className={styles.short}>
        <label className={ui.field}>
          Version name
          <input className={ui.input} value={version} onChange={(e) => setVersion(e.target.value)} pattern="[A-Za-z0-9._\-]{1,40}" maxLength={40} required aria-describedby={`${id}-version`} autoFocus disabled={busy} autoComplete="off" />
          <span id={`${id}-version`} className={ui.muted}>
            Letters, digits, dots and hyphens, for example 2027-1
          </span>
        </label>
        <label className={ui.field}>
          A signature lasts, in days
          <input className={ui.input} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} pattern="\d{1,4}" required aria-describedby={`${id}-days`} disabled={busy} autoComplete="off" />
          <span id={`${id}-days`} className={ui.muted}>
            One year, unless your attorney says otherwise
          </span>
        </label>
      </div>
      <label className={ui.field}>
        Title
        <input className={ui.input} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} required disabled={busy} autoComplete="off" />
      </label>
      <label className={ui.field}>
        Wording
        <textarea className={ui.input} rows={12} value={body} onChange={(e) => setBody(e.target.value)} maxLength={50_000} required aria-describedby={`${id}-body`} disabled={busy} />
        <span id={`${id}-body`} className={ui.muted}>
          Paste it exactly as your attorney wrote it. An empty line starts a new paragraph.
        </span>
      </label>
      <fieldset className={styles.approval} disabled={busy}>
        <legend>Has your attorney approved this wording?</legend>
        <label className={ui.option}>
          <input type="radio" name={`${id}-approved`} checked={approved === true} onChange={() => setApproved(true)} />
          <span>
            <strong>Yes, exactly these words</strong>
            <span>Not an earlier draft, and with nothing changed since. This is recorded with your name. Interviews with real clients can start once they have signed it.</span>
          </span>
        </label>
        <label className={ui.option}>
          <input type="radio" name={`${id}-approved`} checked={approved === false} onChange={() => setApproved(false)} />
          <span>
            <strong>No, this is a draft</strong>
            <span>For trying things out with made-up clients. No interview with a real client can start with it.</span>
          </span>
        </label>
      </fieldset>
      {active ? (
        <label className={ui.option}>
          <input type="checkbox" checked={aware} onChange={(e) => setAware(e.target.checked)} disabled={busy} />
          <span>
            <strong>I know that this replaces version {active.version} at once</strong>
            <span>Every client has to sign the new wording, also those who signed the old one. An interview that is running stops until they do.</span>
          </span>
        </label>
      ) : null}
      <Problem>{error}</Problem>
      <div className={ui.buttons}>
        <button type="submit" className={ui.primary} disabled={busy || !ready}>
          {busy ? 'Publishing' : 'Publish this version'}
        </button>
        <button type="button" className={ui.quiet} disabled={busy} onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}
