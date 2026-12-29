'use client';

import { interview } from '@cpagent/contracts';
import { useId, useState } from 'react';
import type { FormEvent } from 'react';
import { valueText } from '../lib/answers.ts';
import type { AnswerGroup, AnswerRow, Source } from '../lib/answers.ts';
import type { Evidence } from '../lib/types.ts';
import styles from './case.module.css';
import { Problem, When, focusOn, ui, useOpener } from './ui.tsx';
import { useSend } from './useSend.ts';

type Props = {
  caseId: string;
  groups: AnswerGroup[];
  missing: Array<{ key: string; label: string }>;
  readOnly: boolean;
  editing: string | null;
  onEdit: (key: string | null) => void;
  onShow: (evidence: Evidence, from: HTMLElement) => void;
};

/** Every recorded answer with where it comes from. */
export function AnswerTable({ caseId, groups, missing, readOnly, editing, onEdit, onShow }: Props) {
  const listed = new Set(groups.flatMap((g) => g.rows.map((r) => r.key)));
  const addable = missing.filter((m) => !listed.has(m.key));
  // Opened from the attention list: a value for something that has no row yet.
  const adding = editing !== null && !listed.has(editing);

  return (
    <>
      {groups.length === 0 ? <p>Nothing is recorded yet.</p> : null}
      {groups.length > 0 ? (
        <table className={styles.answers}>
          <thead>
            <tr>
              <th scope="col">Item</th>
              <th scope="col">Answer</th>
              <th scope="col">Where it comes from</th>
              <th scope="col">
                <span className={ui.visuallyHidden}>Change</span>
              </th>
            </tr>
          </thead>
          {groups.map((g) => (
            <tbody key={g.id}>
              <tr className={styles.answerGroup}>
                <th scope="rowgroup" colSpan={4}>
                  {g.name}
                </th>
              </tr>
              {g.rows.map((r) => (
                <Row key={r.key} caseId={caseId} group={g.name} row={r} readOnly={readOnly} editing={editing === r.key} onEdit={onEdit} onShow={onShow} />
              ))}
            </tbody>
          ))}
        </table>
      ) : null}
      {!readOnly && (addable.length > 0 || adding) ? <AddValue caseId={caseId} addable={addable} editing={adding ? editing : null} onEdit={onEdit} /> : null}
    </>
  );
}

function SourceText({ source, onShow }: { source: Source; onShow: Props['onShow'] }) {
  return (
    <>
      {source.evidence ? (
        <button type="button" className={ui.quiet} onClick={(e) => onShow(source.evidence!, e.currentTarget)}>
          {source.text}
        </button>
      ) : (
        <span>{source.text}</span>
      )}{' '}
      <span className={ui.muted}>
        <When iso={source.at} />
        {source.unsure ? '. Hard to read' : ''}
      </span>
    </>
  );
}

function Row({ caseId, group, row, readOnly, editing, onEdit, onShow }: { caseId: string; group: string; row: AnswerRow; readOnly: boolean; editing: boolean; onEdit: Props['onEdit']; onShow: Props['onShow'] }) {
  const opener = useOpener(editing);
  return (
    <>
      <tr id={`answer-${row.key}`} tabIndex={-1} data-left={row.value === null ? '' : undefined}>
        <th scope="row">{row.label}</th>
        <td data-label="Answer" className={styles.value}>
          {row.value ?? 'Left for you'}
          {row.earlier.length > 0 ? (
            <details className={styles.earlier}>
              <summary>{row.earlier.length === 1 ? '1 earlier value' : `${row.earlier.length} earlier values`}</summary>
              <ul>
                {row.earlier.map((e) => (
                  <li key={e.id}>
                    <span>{e.value}</span> <SourceText source={e.source} onShow={onShow} />
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </td>
        <td data-label="From">{row.source ? <SourceText source={row.source} onShow={onShow} /> : <span className={ui.muted}>The client did not know</span>}</td>
        <td className={styles.act}>
          {readOnly ? null : (
            <button ref={opener} type="button" className={ui.quiet} aria-expanded={editing} onClick={() => onEdit(editing ? null : row.key)}>
              {row.fact ? 'Change' : 'Fill in'}
              <span className={ui.visuallyHidden}>
                {' '}
                {row.label}, {group}
              </span>
            </button>
          )}
        </td>
      </tr>
      {editing ? (
        <tr className={styles.editRow}>
          <td colSpan={4}>
            <EditValue caseId={caseId} itemKey={row.key} label={row.label} current={row.fact ? { id: row.fact.id, text: valueText(row.key, row.fact.value) } : null} onDone={() => onEdit(null)} />
          </td>
        </tr>
      ) : null}
    </>
  );
}

/** For something nobody was asked about or answered. */
function AddValue({ caseId, addable, editing, onEdit }: { caseId: string; addable: Props['missing']; editing: string | null; onEdit: Props['onEdit'] }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const chosen = editing ?? null;
  if (!open && !chosen) {
    return (
      <div>
        <button type="button" className={ui.quiet} onClick={() => setOpen(true)}>
          Add an answer that is missing
        </button>
      </div>
    );
  }
  return (
    <div className={styles.add} id={chosen ? `answer-${chosen}` : undefined}>
      <label className={ui.field} htmlFor={`${id}-item`}>
        What to add
      </label>
      <select id={`${id}-item`} className={ui.input} value={chosen ?? ''} autoFocus={!chosen} onChange={(e) => onEdit(e.target.value || null)}>
        <option value="">Choose an item</option>
        {addable.map((m) => (
          <option key={m.key} value={m.key}>
            {m.label}
          </option>
        ))}
      </select>
      {chosen ? (
        <EditValue
          key={chosen}
          caseId={caseId}
          itemKey={chosen}
          label={addable.find((m) => m.key === chosen)?.label ?? 'this item'}
          current={null}
          onDone={() => {
            onEdit(null);
            setOpen(false);
            focusOn('answers-title');
          }}
        />
      ) : (
        <div>
          <button type="button" className={ui.quiet} onClick={() => setOpen(false)}>
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}

const HINTS: Partial<Record<interview.FactType, string>> = { money: 'Dollars and cents, for example 1234.56', ein: '12-3456789', state: 'Two letters', zip: '5 digits', count: 'A whole number from 0 to 20' };

/** A value entered by the CPA, with the reason. The one it replaces stays in the history. */
function EditValue({ caseId, itemKey, label, current, onDone }: { caseId: string; itemKey: string; label: string; current: { id: string; text: string } | null; onDone: () => void }) {
  const id = useId();
  const { send, busy, error, setError } = useSend();
  const def = interview.definitionFor(itemKey);
  const [value, setValue] = useState('');
  const [note, setNote] = useState('');
  if (!def) return <p>This item cannot be changed here.</p>;
  const options = def.type === 'yes_no' ? [['yes', 'Yes'], ['no', 'No']] : def.type === 'choice' ? (def.choices ?? []).map((c) => [c, valueText(itemKey, c)]) : null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    const parsed = interview.parseFactValue(def!, value);
    if (!parsed.ok) return setError(HINTS[def!.type] ? `This is not a valid value. What fits here: ${HINTS[def!.type]}.` : 'This is not a valid value.');
    // The value on file may be entered again: that is how the CPA says it is right and the form is not.
    const res = await send(`/api/cases/${caseId}/facts`, { key: itemKey, value, note: note.trim(), ...(current ? { supersedes: current.id } : {}) });
    if (res.ok) onDone();
  }
  return (
    <form className={styles.edit} onSubmit={submit} aria-label={`${current ? 'Change' : 'Fill in'} ${label}`}>
      <label className={ui.field}>
        {current ? `New value for ${label}` : label}
        {options ? (
          <select id={`value-${itemKey}`} className={ui.input} value={value} onChange={(e) => setValue(e.target.value)} required autoFocus disabled={busy}>
            <option value="">Choose</option>
            {options.map(([v, text]) => (
              <option key={v} value={v}>
                {text}
              </option>
            ))}
          </select>
        ) : (
          <input id={`value-${itemKey}`} className={ui.input} value={value} onChange={(e) => setValue(e.target.value)} required maxLength={200} autoFocus disabled={busy} autoComplete="off" inputMode={def.type === 'money' ? 'decimal' : def.type === 'count' ? 'numeric' : undefined} aria-describedby={HINTS[def.type] ? `${id}-hint` : undefined} data-gramm="false" />
        )}
        {HINTS[def.type] ? (
          <span id={`${id}-hint`} className={ui.muted}>
            {HINTS[def.type]}
          </span>
        ) : null}
      </label>
      <label className={ui.field}>
        Where you have it from
        <input className={ui.input} value={note} onChange={(e) => setNote(e.target.value)} required maxLength={500} disabled={busy} autoComplete="off" aria-describedby={`${id}-note`} data-gramm="false" data-enable-grammarly="false" />
        <span id={`${id}-note`} className={ui.muted}>
          For example “Phone call on January 12”, or “Checked against the paper” to confirm the value on file. {current ? `${current.text} stays visible as the earlier value.` : ''}
        </span>
      </label>
      <Problem>{error}</Problem>
      <div className={ui.buttons}>
        <button type="submit" className={ui.primary} disabled={busy || !value.trim() || !note.trim()}>
          {busy ? 'Saving' : 'Save'}
        </button>
        <button type="button" className={ui.quiet} disabled={busy} onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}
