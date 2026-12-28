'use client';

import { useState } from 'react';
import type { FormEvent } from 'react';
import { post } from '../lib/client.ts';
import type { ShellProps } from './Portal.tsx';
import { Shell } from './Shell.tsx';
import { ArrowRight, Headline, Stage, ui } from './ui.tsx';
import styles from './views.module.css';

const ERRORS: Record<string, string> = {
  invitation_invalid: 'That code is not valid, or it has expired. Check the email from your CPA, or ask them for a new code.',
  unauthenticated: 'Your session has ended. Sign in again.',
  bad_request: 'Enter the code exactly as it appears in the email.',
};

export function JoinStep({ shell, onDone }: { shell: ShellProps; onDone: () => void }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!code.trim() || busy) return;
    setBusy(true);
    setError(null);
    const res = await post('/api/join', { code: code.trim() });
    setBusy(false);
    // already_registered: this sign-in has an account, so the next step applies.
    if (res.ok || res.error === 'already_registered') return onDone();
    setError(ERRORS[res.error] ?? 'The code could not be checked right now. Try again in a minute.');
  }

  return (
    <Shell {...shell}>
      <div className={styles.center}>
        <Stage labelledBy="join-title">
          <Headline lead="Enter" rest="your invitation code" id="join-title" />
          <p className={ui.lede}>Your CPA sent it to you by email. It links your account to your tax return.</p>
          <form className={`${ui.card} ${styles.joinCard}`} onSubmit={submit} noValidate>
            <div className={ui.field}>
              <label htmlFor="invitation-code" className={ui.label}>
                Invitation code
              </label>
              <input
                id="invitation-code"
                className={ui.input}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                required
                maxLength={200}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? 'invitation-error' : undefined}
              />
            </div>
            {error ? (
              <p id="invitation-error" className={ui.error} role="alert">
                {error}
              </p>
            ) : null}
            <button type="submit" className={`${ui.primary} ${styles.wide}`} disabled={busy || !code.trim()}>
              {busy ? 'Checking' : 'Join'}
              <ArrowRight />
            </button>
          </form>
        </Stage>
      </div>
    </Shell>
  );
}
