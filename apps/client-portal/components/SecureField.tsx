'use client';

import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import type { SecureAction } from '../lib/types.ts';
import styles from './secure.module.css';
import { ui } from './ui.tsx';

const PROMISE = 'Encrypted, and never shown to the AI. Only your CPA can see it.';

const PLACEHOLDERS: Record<SecureAction['kind'], string> = {
  ssn: '9 digits',
  itin: '9 digits',
  bank_routing: '9 digits',
  bank_account: '4 to 17 digits',
  bank_account_type: '',
  date_of_birth: '',
};

/** Where to find it, said before anyone gets it wrong. */
const HINTS: Partial<Record<SecureAction['kind'], string>> = {
  bank_routing: "The first nine digits at the bottom left of a paper check, or look in your bank's app.",
  bank_account: "On a paper check it is usually the number after the routing number. It is also in your bank's app.",
};

const ACCOUNT_TYPES = [
  { value: 'checking', label: 'Checking' },
  { value: 'savings', label: 'Savings' },
];

/**
 * A field for a sensitive identifier, kept apart from the chat. The value goes only to the vault,
 * is never logged or put in a URL, and is cleared from the field as soon as it is submitted.
 */
export function SecureField({ action, disabled, onSave }: { action: SecureAction; disabled: boolean; onSave: (action: SecureAction, value: string) => Promise<string | null> }) {
  const id = useId();
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isDate = action.kind === 'date_of_birth';
  const isChoice = action.kind === 'bank_account_type';
  const hint = HINTS[action.kind];
  const describedBy = `${id}-note${error ? ` ${id}-error` : ''}`;

  async function submit(e: FormEvent) {
    e.preventDefault();
    const v = value.trim();
    if (!v || busy) return;
    setValue('');
    setBusy(true);
    setError(null);
    const err = await onSave(action, v);
    setBusy(false);
    if (err) setError(err);
  }

  return (
    <form className={styles.field} onSubmit={submit} noValidate autoComplete="off">
      {isChoice ? null : (
        <label htmlFor={`${id}-value`} className={styles.label}>
          {action.label}
        </label>
      )}
      <div className={styles.row}>
        {isChoice ? (
          <fieldset className={styles.choice} aria-describedby={describedBy} disabled={busy}>
            <legend className={styles.label}>{action.label}</legend>
            {ACCOUNT_TYPES.map((t) => (
              <label key={t.value}>
                <input type="radio" name={`${id}-value`} value={t.value} checked={value === t.value} onChange={() => setValue(t.value)} />
                {t.label}
              </label>
            ))}
          </fieldset>
        ) : (
          <input
            id={`${id}-value`}
            className={`${ui.input} ${styles.input}`}
            type={isDate ? 'date' : 'text'}
            inputMode={isDate ? undefined : 'numeric'}
            max={isDate ? new Date().toISOString().slice(0, 10) : undefined}
            min={isDate ? '1900-01-01' : undefined}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={PLACEHOLDERS[action.kind] || undefined}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            maxLength={40}
            data-1p-ignore
            data-lpignore="true"
            // Asks Grammarly to stay off: it sends what people type to its own servers.
            data-gramm="false"
            data-gramm_editor="false"
            data-enable-grammarly="false"
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy}
            disabled={busy}
          />
        )}
        <button type="submit" className={ui.primary} disabled={!value.trim() || busy || disabled}>
          {busy ? 'Saving' : 'Save'}
        </button>
      </div>
      {error ? (
        <p id={`${id}-error`} className={ui.error} role="alert">
          {error}
        </p>
      ) : null}
      <p id={`${id}-note`} className={styles.note}>
        {hint && !error ? `${hint} ` : ''}
        {PROMISE}
        {disabled && !busy && value ? ' You can save this as soon as CPAgent has replied.' : ''}
      </p>
    </form>
  );
}
