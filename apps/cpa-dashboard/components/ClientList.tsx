'use client';

import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { groupClients, usualTaxYear } from '../lib/clients.ts';
import type { ClientRow } from '../lib/clients.ts';
import type { Invitation, Overview } from '../lib/types.ts';
import styles from './clients.module.css';
import { NotLoaded, Problem, When, focusOn, ui, useOpener } from './ui.tsx';
import { useSend } from './useSend.ts';

export function ClientList({ overview, portalUrl, now }: { overview: Overview; portalUrl: string | null; now: string }) {
  const { clients, invitations, cases, unread, consentText } = overview;
  const [inviting, setInviting] = useState(false);
  /** A code is on the page. It cannot be shown again, so nothing may take it away without asking. */
  const [holding, setHolding] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const today = new Date(now);
  // Without the clients or the returns, a list would say wrong things: that someone has no return, for example.
  const groups = clients.ok && cases.ok ? groupClients(clients.data, cases.data, invitations.ok ? invitations.data : [], unread.ok ? unread.data : [], today) : [];

  return (
    <div className={styles.page}>
      <div className={styles.head}>
        <h1 id="clients-title" tabIndex={-1} className={ui.name}>
          Clients
        </h1>
        <button ref={opener} type="button" className={ui.primary} aria-expanded={inviting} onClick={() => (holding ? setLeaving(true) : setInviting(!inviting))}>
          Invite a client
        </button>
      </div>
      {inviting ? (
        <Invite
          portalUrl={portalUrl}
          onCode={() => setHolding(true)}
          leaving={leaving}
          onStay={() => setLeaving(false)}
          onClose={() => {
            setInviting(false);
            setHolding(false);
            setLeaving(false);
            opener.current?.focus();
          }}
        />
      ) : null}

      {consentText.ok && consentText.data === null ? (
        <p className={ui.waiting}>
          There is no consent wording yet, so no client can start. <Link href="/consent">Add the wording</Link>
        </p>
      ) : consentText.ok && consentText.data && !consentText.data.approvedByCounsel ? (
        <p className={ui.waiting}>
          The consent wording is a draft that counsel has not approved. No real client can be interviewed with it. <Link href="/consent">See the wording</Link>
        </p>
      ) : null}
      {!consentText.ok ? <NotLoaded what="The consent wording" error={consentText.error} /> : null}
      {!clients.ok ? <NotLoaded what="Your clients" error={clients.error} /> : null}
      {!cases.ok ? <NotLoaded what="The returns" error={cases.error} /> : null}
      {!invitations.ok ? <NotLoaded what="Your invitations" error={invitations.error} /> : null}
      {!unread.ok ? <NotLoaded what="New messages" error={unread.error} /> : null}

      {clients.ok && cases.ok && groups.length === 0 ? (
        <div className={ui.paper}>
          <h2 className={ui.title}>No clients yet</h2>
          <p>Invite your first client. They join with the code you send them, and then you open their tax return here.</p>
        </div>
      ) : null}
      {groups.length > 0 ? (
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">Client</th>
              <th scope="col">Return</th>
              <th scope="col">Where it stands</th>
              <th scope="col">
                <span className={ui.visuallyHidden}>What you can do</span>
              </th>
            </tr>
          </thead>
          {groups.map((g) => (
            <tbody key={g.id} data-group={g.id}>
              <tr className={styles.group}>
                <th scope="rowgroup" colSpan={4}>
                  <span className={styles.groupTitle}>
                    {g.title} <span className={styles.count}>{g.rows.length}</span>
                  </span>
                  <span className={styles.hint}>{g.hint}</span>
                </th>
              </tr>
              {g.rows.map((r) => (
                <Row key={`${g.id}-${r.id}`} row={r} today={today} />
              ))}
            </tbody>
          ))}
        </table>
      ) : null}
    </div>
  );
}

function Row({ row, today }: { row: ClientRow; today: Date }) {
  const { action } = row;
  return (
    <tr>
      <th scope="row">
        {action.type === 'open' ? (
          <Link href={`/cases/${action.caseId}`} className={styles.who} prefetch={false}>
            {row.name}
          </Link>
        ) : (
          <span className={styles.who}>{row.name}</span>
        )}
        <span className={styles.email}>{row.email}</span>
      </th>
      <td data-label="Return">{row.taxYear ?? <span className={ui.muted}>None</span>}</td>
      <td data-label="Where it stands">
        {row.stage}{' '}
        <span className={ui.muted}>
          {row.since.word} <When iso={row.since.at} />
        </span>
        {action.type === 'open' && row.unread > 0 ? (
          <Link href={`/cases/${action.caseId}?show=messages#evidence`} className={styles.unread} prefetch={false}>
            {row.unread} new {row.unread === 1 ? 'message' : 'messages'}
            <span className={ui.visuallyHidden}> from {row.name}</span>
          </Link>
        ) : null}
      </td>
      <td className={styles.act}>
        {action.type === 'open' ? (
          <Link href={`/cases/${action.caseId}`} className={ui.quiet} prefetch={false}>
            Open<span className={ui.visuallyHidden}> the return of {row.name}</span>
          </Link>
        ) : action.type === 'withdraw' ? (
          <Withdraw invitationId={action.invitationId} over={action.over} name={row.name} />
        ) : null}
        {row.newReturn ? <NewReturn {...row.newReturn} name={row.name} first={row.taxYear === null} today={today} /> : null}
      </td>
    </tr>
  );
}

/** Opens a return in two steps, because its year cannot be changed afterwards. */
function NewReturn({ clientId, years, name, first, today }: { clientId: string; years: number[]; name: string; /** The client has none yet. */ first: boolean; today: Date }) {
  const { send, busy, error, setError } = useSend();
  const usual = usualTaxYear(today);
  const [asking, setAsking] = useState(false);
  // When the usual year is taken, the CPA says which one it is.
  const [year, setYear] = useState<number | null>(null);
  const chosen = year ?? (years.includes(usual) ? usual : null);
  const opener = useOpener(asking);
  if (!asking) {
    return (
      <button ref={opener} type="button" className={first ? ui.secondary : ui.quiet} onClick={() => setAsking(true)}>
        {first ? 'Open a return' : 'Add another year'}
        <span className={ui.visuallyHidden}> for {name}</span>
      </button>
    );
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    const res = await send('/api/cases', { clientUserId: clientId, taxYear: chosen });
    if (!res.ok) return;
    setAsking(false);
    setYear(null);
    focusOn('clients-title');
  }
  return (
    <form className={`${styles.inline} ${styles.newReturn}`} onSubmit={submit} aria-label={`Open a return for ${name}`}>
      <label className={styles.year}>
        Tax year
        <select className={ui.input} value={chosen ?? ''} onChange={(e) => setYear(Number(e.target.value))} required autoFocus disabled={busy}>
          {chosen === null ? <option value="">Choose</option> : null}
          {years.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" className={ui.primary} disabled={busy || chosen === null}>
        {busy ? 'Opening' : chosen === null ? 'Open the return' : `Open the ${chosen} return`}
      </button>
      <button
        type="button"
        className={ui.quiet}
        disabled={busy}
        onClick={() => {
          setAsking(false);
          setYear(null);
          setError(null);
        }}
      >
        Cancel
      </button>
      <p role="status">
        {chosen !== null && chosen !== usual ? <strong>Most returns opened now are for {usual}, and this one is for {chosen}. </strong> : null}
        The year cannot be changed afterwards.
      </p>
      <Problem>{error}</Problem>
    </form>
  );
}

function Withdraw({ invitationId, over, name }: { invitationId: string; /** The code has run out already. */ over: boolean; name: string }) {
  const { send, busy, error } = useSend();
  const [asking, setAsking] = useState(false);
  const opener = useOpener(asking);
  if (!asking) {
    return (
      <button ref={opener} type="button" className={ui.quiet} onClick={() => setAsking(true)}>
        Withdraw<span className={ui.visuallyHidden}> the invitation of {name}</span>
      </button>
    );
  }
  return (
    <div className={styles.inline} role="group" aria-label={`Withdraw the invitation of ${name}`}>
      <span>{over ? 'The code no longer works. This takes it off your list.' : 'The code stops working.'}</span>
      <button type="button" className={ui.danger} autoFocus disabled={busy} onClick={() => void send(`/api/invitations/${invitationId}/revoke`, {}).then((r) => r.ok && focusOn('clients-title'))}>
        {busy ? 'Withdrawing' : 'Withdraw it'}
      </button>
      <button type="button" className={ui.quiet} disabled={busy} onClick={() => setAsking(false)}>
        Keep it
      </button>
      <Problem>{error}</Problem>
    </div>
  );
}

/** Invites a client and shows their code. The code is only ever in this component's memory. */
function Invite({ portalUrl, onCode, leaving, onStay, onClose }: { portalUrl: string | null; onCode: () => void; /** Something else was asked for while the code is shown. */ leaving: boolean; onStay: () => void; onClose: () => void }) {
  const id = useId();
  const { send, busy, error, setError } = useSend();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [made, setMade] = useState<(Invitation & { code: string }) | null>(null);
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);

  // Reloading, closing the tab or following a link would lose the code too.
  useEffect(() => {
    if (!made) return;
    const stay = (e: BeforeUnloadEvent) => e.preventDefault();
    const follow = (e: MouseEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest('a[href]') || e.metaKey || e.ctrlKey) return;
      if (window.confirm('The invitation code cannot be shown again. Leave this page?')) return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('beforeunload', stay);
    document.addEventListener('click', follow, true);
    return () => {
      window.removeEventListener('beforeunload', stay);
      document.removeEventListener('click', follow, true);
    };
  }, [made]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const res = await send<Invitation & { code: string }>('/api/invitations', { displayName: name.trim(), email: email.trim() });
    if (res.ok) {
      setMade(res.data);
      onCode();
    }
    else if (res.error === 'bad_request') setError('Check the email address: it does not look complete.');
  }

  if (made) {
    return (
      <section className={`${ui.paper} ${styles.invite}`} aria-labelledby={`${id}-made`}>
        <h2 id={`${id}-made`} className={ui.title}>
          Send this code to {made.displayName}
        </h2>
        <p>
          <strong>It is shown only now.</strong> CPAgent does not keep it, so nobody can look it up later. If it gets lost, withdraw the invitation and make a new one.
        </p>
        <div className={styles.code}>
          <code tabIndex={0} aria-label="Invitation code">
            {made.code}
          </code>
          <button
            type="button"
            className={ui.secondary}
            autoFocus
            onClick={() =>
              void navigator.clipboard.writeText(made.code).then(
                () => setCopied('yes'),
                () => setCopied('no'),
              )
            }
          >
            Copy the code
          </button>
          <span role="status" className={ui.muted}>
            {copied === 'yes' ? 'Copied' : copied === 'no' ? 'Your browser did not allow it. Select the code and copy it.' : ''}
          </span>
        </div>
        <p>
          They create an account{portalUrl ? <> at {portalUrl}</> : null} with {made.email}, enter the code, and then show up here. It works until <When iso={made.expiresAt} />.
        </p>
        {leaving ? (
          <div className={ui.waiting} role="group" aria-label="The code is still here">
            <p>Have you sent this code? Once it is closed, nobody can see it again.</p>
            <div className={ui.buttons}>
              <button type="button" className={ui.primary} autoFocus onClick={onStay}>
                Keep it here
              </button>
              <button type="button" className={ui.quiet} onClick={onClose}>
                I have sent it, close this
              </button>
            </div>
          </div>
        ) : (
          <div>
            <button type="button" className={ui.quiet} onClick={onClose}>
              I have sent it, close this
            </button>
          </div>
        )}
      </section>
    );
  }
  return (
    <form className={`${ui.paper} ${styles.invite}`} onSubmit={submit} aria-label="Invite a client">
      <div className={styles.fields}>
        <label className={ui.field}>
          Full name
          <input className={ui.input} value={name} onChange={(e) => setName(e.target.value)} required maxLength={200} autoComplete="off" autoFocus disabled={busy} />
        </label>
        <label className={ui.field}>
          Email address
          <input className={ui.input} type="email" value={email} onChange={(e) => setEmail(e.target.value)} required maxLength={320} autoComplete="off" disabled={busy} />
        </label>
        <div className={ui.buttons}>
          <button type="submit" className={ui.primary} disabled={busy || !name.trim() || !email.trim()}>
            {busy ? 'Making the code' : 'Make an invitation code'}
          </button>
          <button type="button" className={ui.quiet} disabled={busy} onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
      <p className={ui.muted}>CPAgent does not send the code. You do, in the way you normally write to this client.</p>
      <Problem>{error}</Problem>
    </form>
  );
}
