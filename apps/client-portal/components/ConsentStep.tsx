'use client';

import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { post } from '../lib/client.ts';
import type { ClientReturn, ConsentText } from '../lib/types.ts';
import { Messages, useClientMessages } from './Messages.tsx';
import type { ShellProps } from './Portal.tsx';
import { Shell } from './Shell.tsx';
import { CheckIcon, Headline, ui } from './ui.tsx';
import styles from './views.module.css';

/** The same rule as the consent service: case and spacing do not matter. */
const normalize = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

const ERRORS: Record<string, string> = {
  signature_mismatch: 'Your signature must match your full legal name exactly.',
  consent_text_not_active: 'The consent form has changed since you opened this page. Reload the page to read the current version.',
  case_closed: 'This tax return is closed. Contact your CPA.',
  unauthenticated: 'Your session has ended. Sign in again.',
};

type Props = { shell: ShellProps; demo: boolean; caseId: string; returns: ClientReturn[]; name: string; text: ConsentText; onDone: () => void };

export function ConsentStep({ shell, caseId, returns, name, text, onDone }: Props) {
  const messages = useClientMessages(returns);
  const [taxpayerName, setTaxpayerName] = useState(name);
  const [signature, setSignature] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copy, setCopy] = useState<string | null>(null);

  const paragraphs = useMemo(() => text.body.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean), [text.body]);
  const matches = signature.trim().length > 0 && normalize(signature) === normalize(taxpayerName);
  const showMismatch = signature.trim().length > 0 && !matches;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!matches || busy) return;
    setBusy(true);
    setError(null);
    const res = await post<{ copy: { text: string } }>(`/api/cases/${caseId}/consents`, {
      consentTextId: text.id,
      taxpayerName: taxpayerName.trim(),
      signatureName: signature.trim(),
      agree: true,
    });
    setBusy(false);
    if (res.ok) return setCopy(res.data.copy.text);
    setError(ERRORS[res.error] ?? 'Your signature could not be saved. Try again in a minute.');
  }

  return (
    <Shell {...shell} status={<Messages messages={messages} />}>
      <div className={styles.top}>
        <div className={styles.intro}>
          <Headline>Before we begin</Headline>
          <p className={ui.lede}>Your CPA needs your signed consent before the interview can start. Read it, then sign by typing your full name.</p>
        </div>

        <article className={`${ui.sheet} ${styles.document}`} aria-labelledby="consent-title">
          <div className={styles.docMeta}>
            <span>Section 7216 consent</span>
            <span>Version {text.version}</span>
          </div>
          <h2 id="consent-title" className={styles.docTitle}>
            {text.title}
          </h2>
          <div className={styles.docBody}>
            {paragraphs.map((p, i) => (
              <p key={i}>{p}</p>
            ))}
          </div>

          <hr className={styles.rule} />

          {copy ? (
            <Signed copy={copy} onContinue={onDone} />
          ) : (
            <form className={styles.signForm} onSubmit={submit} noValidate>
              <div className={ui.field}>
                <label htmlFor="taxpayer-name" className={ui.label}>
                  Full legal name
                </label>
                <input
                  id="taxpayer-name"
                  className={ui.input}
                  value={taxpayerName}
                  onChange={(e) => setTaxpayerName(e.target.value)}
                  autoComplete="name"
                  maxLength={200}
                  required
                />
              </div>
              <div className={ui.field}>
                <label htmlFor="signature" className={ui.label}>
                  Signature
                </label>
                <input
                  id="signature"
                  className={`${ui.input} ${styles.signature}`}
                  value={signature}
                  onChange={(e) => setSignature(e.target.value)}
                  placeholder="Type your full name"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={200}
                  required
                  aria-invalid={showMismatch ? true : undefined}
                  aria-describedby="signature-hint"
                />
                <p id="signature-hint" className={showMismatch ? ui.error : ui.hint}>
                  {showMismatch ? 'This must match your full legal name above.' : 'Typing your name here is your electronic signature.'}
                </p>
              </div>
              {error ? (
                <p className={ui.error} role="alert">
                  {error}
                </p>
              ) : null}
              <div className={styles.actions}>
                <button type="submit" className={ui.primary} disabled={!matches || busy}>
                  {busy ? 'Signing' : 'I agree and sign'}
                </button>
              </div>
            </form>
          )}
        </article>
      </div>
    </Shell>
  );
}

/** After signing: the client can save a copy (required at signing), then go on to the interview. */
function Signed({ copy, onContinue }: { copy: string; onContinue: () => void }) {
  const [href, setHref] = useState<string | null>(null);
  useEffect(() => {
    const url = URL.createObjectURL(new Blob([copy], { type: 'text/plain;charset=utf-8' }));
    setHref(url);
    return () => URL.revokeObjectURL(url);
  }, [copy]);

  return (
    <div className={styles.signed} role="status">
      <p className={styles.signedLabel}>
        <CheckIcon />
        Signed
      </p>
      <p className={ui.hint}>Save a copy for your records. You can also ask your CPA for one at any time.</p>
      <div className={styles.actions}>
        {href ? (
          <a className={ui.quiet} href={href} download="cpagent-consent.txt">
            Save a copy
          </a>
        ) : null}
        <button type="button" className={ui.primary} onClick={onContinue}>
          Start the interview
        </button>
      </div>
    </div>
  );
}
