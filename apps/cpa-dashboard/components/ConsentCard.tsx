'use client';

import { get } from '@cpagent/web-kit/client.ts';
import { useState } from 'react';
import { standsFor } from '../lib/consent.ts';
import type { Consent, ConsentText, Part } from '../lib/types.ts';
import { problemText } from '../lib/wording.ts';
import styles from './case.module.css';
import { NotLoaded, Problem, When, ui, useKeepFocus } from './ui.tsx';

export function ConsentCard({ consents, active, now }: { consents: Part<Consent[]>; active: Part<ConsentText | null>; now: string }) {
  return (
    <section id="consent" aria-labelledby="consent-title" className={styles.section}>
      <h2 id="consent-title" className={ui.title}>
        Consent
      </h2>
      {!consents.ok ? <NotLoaded what="The consent" error={consents.error} /> : null}
      {consents.ok && consents.data.length === 0 ? <p>The client has not signed yet, so the interview cannot start.</p> : null}
      {consents.ok ? (
        <ul className={styles.consents}>
          {consents.data.map((c) => (
            <Signed key={c.id} consent={c} stands={standsFor(c, consents.data, active, new Date(now))} />
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function Signed({ consent: c, stands }: { consent: Consent; stands: ReturnType<typeof standsFor> }) {
  const [copy, setCopy] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keepFocus = useKeepFocus(busy);

  async function show() {
    if (copy !== null) return setCopy(null);
    keepFocus();
    setBusy(true);
    setError(null);
    const res = await get<{ text: string }>(`/api/consents/${c.id}/copy`);
    setBusy(false);
    if (res.ok) setCopy(res.data.text);
    else setError(problemText(res.error));
  }
  return (
    <li>
      <p>
        Signed by {c.taxpayerName} on <When iso={c.signedAt} time />, version {c.consentTextVersion}, for {c.preparerName}.{' '}
        {c.revokedAt ? (
          <strong>
            Withdrawn on <When iso={c.revokedAt} />.
          </strong>
        ) : stands === 'over' ? (
          
          <strong>
            Ran out on <When iso={c.expiresAt} />.
          </strong>
        ) : stands === 'replaced' ? (
          'Replaced by a newer one.'
        ) : (
          <>
            Valid until <When iso={c.expiresAt} />.
          </>
        )}
      </p>
      {stands === 'sign_again' ? <p className={ui.muted}>You have published newer wording since. The interview can only go on once the client signs that.</p> : null}
      <button type="button" className={ui.quiet} aria-expanded={copy !== null} disabled={busy} onClick={() => void show()}>
        {busy ? 'Opening' : copy !== null ? 'Hide the copy' : 'Read the signed copy'}
      </button>
      <Problem>{error}</Problem>
      {copy !== null ? (
        <pre className={styles.copy} tabIndex={0} aria-label="Signed consent">
          {copy}
        </pre>
      ) : null}
    </li>
  );
}
