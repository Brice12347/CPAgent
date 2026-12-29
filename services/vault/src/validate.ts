import type { IdentifierKind } from '@cpagent/contracts';

export type Validated = { ok: true; value: string; masked: string } | { ok: false; reason: string };

/** Drops spaces, every kind of hyphen, and the hidden marks that pasted text can carry. */
const digits = (s: string) => s.replace(/[\s\p{Pd}\p{Cf}\u2212]/gu, '');

function ssn(raw: string): Validated {
  const d = digits(raw);
  if (!/^\d{9}$/.test(d)) return { ok: false, reason: 'ssn_must_be_9_digits' };
  const area = Number(d.slice(0, 3));
  if (area === 0 || area === 666 || area >= 900) return { ok: false, reason: 'ssn_invalid' };
  if (d.slice(3, 5) === '00' || d.slice(5) === '0000') return { ok: false, reason: 'ssn_invalid' };
  return { ok: true, value: d, masked: `***-**-${d.slice(5)}` };
}

function itin(raw: string): Validated {
  const d = digits(raw);
  if (!/^\d{9}$/.test(d)) return { ok: false, reason: 'itin_must_be_9_digits' };
  const group = Number(d.slice(3, 5));
  const validGroup = (group >= 50 && group <= 65) || (group >= 70 && group <= 88) || (group >= 90 && group <= 92) || (group >= 94 && group <= 99);
  if (d[0] !== '9' || !validGroup) return { ok: false, reason: 'itin_invalid' };
  return { ok: true, value: d, masked: `***-**-${d.slice(5)}` };
}

/** ABA routing numbers carry a checksum: 3(d1+d4+d7) + 7(d2+d5+d8) + (d3+d6+d9) is a multiple of 10. */
function routing(raw: string): Validated {
  const d = digits(raw);
  if (!/^\d{9}$/.test(d)) return { ok: false, reason: 'routing_must_be_9_digits' };
  const n = [...d].map(Number) as [number, number, number, number, number, number, number, number, number];
  const sum = 3 * (n[0] + n[3] + n[6]) + 7 * (n[1] + n[4] + n[7]) + (n[2] + n[5] + n[8]);
  if (sum % 10 !== 0) return { ok: false, reason: 'routing_checksum_failed' };
  return { ok: true, value: d, masked: `*****${d.slice(5)}` };
}

function account(raw: string): Validated {
  const d = digits(raw);
  if (!/^\d{4,17}$/.test(d)) return { ok: false, reason: 'account_must_be_4_to_17_digits' };
  return { ok: true, value: d, masked: `****${d.slice(-4)}` };
}

function accountType(raw: string): Validated {
  const v = raw.trim().toLowerCase();
  if (v !== 'checking' && v !== 'savings') return { ok: false, reason: 'account_type_must_be_checking_or_savings' };
  return { ok: true, value: v, masked: v === 'checking' ? 'Checking' : 'Savings' };
}

function dateOfBirth(raw: string, now = new Date()): Validated {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (!m) return { ok: false, reason: 'date_must_be_yyyy_mm_dd' };
  const date = new Date(`${m[0]}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== m[0]) return { ok: false, reason: 'date_invalid' };
  if (date > now || Number(m[1]) < 1900) return { ok: false, reason: 'date_out_of_range' };
  return { ok: true, value: m[0], masked: '****-**-**' };
}

export function validateIdentifier(kind: IdentifierKind, raw: string): Validated {
  switch (kind) {
    case 'ssn':
      return ssn(raw);
    case 'itin':
      return itin(raw);
    case 'bank_routing':
      return routing(raw);
    case 'bank_account':
      return account(raw);
    case 'bank_account_type':
      return accountType(raw);
    case 'date_of_birth':
      return dateOfBirth(raw);
  }
}
