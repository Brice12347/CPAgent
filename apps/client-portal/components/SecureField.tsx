'use client';

import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import type { SavedIdentifier, SecureAction } from '../lib/types.ts';
import styles from './secure.module.css';
import { CheckIcon, LockIcon, ui } from './ui.tsx';

const PROMISE = 'Encrypted, and never shown to the AI. Only your CPA can see it.';

const PLACEHOLDERS: Record<SecureAction['kind'], string> = {
  ssn: '9 digits',
  itin: '9 digits',
  bank_routing: '9 digits',
  bank_account: '4 to 17 digits',
  date_of_birth: '',
};

/**
 * A field for a sensitive identifier, kept apart from the chat. The value goes only to the vault,
 * is never logged or put in a URL, and is cleared from the field as soon as it is submitted.
 */
export function SecureField({
  action,
  disabled,
  onSave,
}: {
  action: SecureAction;
  disabled: boolean;
  onSave: (action: SecureAction, value: string) => Promise<string | null>;
}) {
  const id = useId();
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isDate = action.kind === 'date_of_birth';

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
    <form className={`${styles.card} ${styles.open}`} onSubmit={submit} noValidate autoComplete="off">
      <div className={styles.head}>
        <span className={styles.badge}>
          <LockIcon />
          Secure
        </span>
      </div>
      <label htmlFor={`${id}-value`} className={styles.label}>
        {action.label}
      </label>
      <div className={styles.row}>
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
          aria-invalid={error ? true : undefined}
          aria-describedby={`${id}-note${error ? ` ${id}-error` : ''}`}
          disabled={busy}
        />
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
        {PROMISE}
      </p>
    </form>
  );
}

/** A field already saved: only the masked form, which the vault returned, is shown. */
export function SavedField({ item }: { item: SavedIdentifier }) {
  return (
    <div className={styles.card}>
      <div className={styles.head}>
        <span className={styles.badge}>
          <LockIcon />
          Secure
        </span>
        <span className={styles.saved}>
          <CheckIcon />
          Saved
        </span>
      </div>
      <p className={styles.label}>{item.label}</p>
      <p className={styles.masked}>
        <span className={ui.visuallyHidden}>Saved as </span>
        {item.masked}
      </p>
      <p className={styles.note}>{PROMISE}</p>
    </div>
  );
}
