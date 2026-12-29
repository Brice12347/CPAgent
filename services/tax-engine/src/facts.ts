import { interview, type cases } from '@cpagent/contracts';
import { toCents } from './money.ts';

/** Something missing, unusable or out of scope, that keeps a line from being computed. */
export type Need = { id: string; text: string; facts: string[] };

/** A fact's value, or what is needed to have one. */
export type Read<T> = { ok: true; value: T } | { ok: false; need: Need };

/** The items of one repeated group, for example every W-2, by their place in the facts. */
export type Items = { ok: true; indexes: number[] } | { ok: false; need: Need };

/** The documents service marks a value read with less certainty than this for the CPA (MIN_CONFIDENCE there). */
const MIN_CONFIDENCE = 0.9;

/**
 * Reads the active facts of a case. The case service stores any JSON for a key, so every value is
 * checked against the catalog here, and one that does not fit counts as missing. So does one that
 * an accepted form contradicts, until the CPA records which is right.
 */
export function factReader({ facts, forms }: cases.CaseRecord) {
  const active = new Map(facts.filter((f) => f.status === 'active').map((f) => [f.key, f]));

  /** When a form that shows something else was accepted, by the key of the fact. */
  const contradicted = new Map<string, number>();
  for (const form of forms) {
    for (const [field, box] of Object.entries(form.boxes)) {
      const key = `${form.place}.${field}`;
      if (box === 'conflict') contradicted.set(key, Math.max(Date.parse(form.createdAt), contradicted.get(key) ?? 0));
    }
  }
  const inConflict = (fact: cases.Fact) => {
    const since = contradicted.get(fact.key);
    return since !== undefined && !(fact.source.type === 'cpa' && Date.parse(fact.createdAt) > since);
  };

  function read(key: string, type: interview.FactType): Read<string | number | boolean> {
    const def = interview.definitionFor(key);
    if (!def || def.type !== type) throw new Error(`not a ${type} fact: ${key}`);
    const index = /\[(\d+)\]/.exec(key)?.[1];
    const label = index === undefined ? def.label : `${def.label} (item ${Number(index) + 1})`;
    const fact = active.get(key);
    if (!fact) return { ok: false, need: { id: `fact:${key}`, text: `Not recorded: ${label}.`, facts: [key] } };
    if (inConflict(fact)) {
      return { ok: false, need: { id: `conflict:${key}`, text: `An accepted form showed something else than the value on file: ${label}. Record the right one, even if it is on file by now.`, facts: [key] } };
    }
    const kind = type === 'yes_no' ? 'boolean' : type === 'money' || type === 'count' ? 'number' : 'string';
    const parsed = typeof fact.value === kind ? interview.parseFactValue(def, String(fact.value)) : { ok: false as const };
    if (!parsed.ok) return { ok: false, need: { id: `fact:${key}`, text: `The recorded value cannot be used: ${label}.`, facts: [key] } };
    return { ok: true, value: parsed.value };
  }

  return {
    has: (key: string) => active.has(key),
    text: (key: string, type: 'text' | 'choice' | 'state') => read(key, type) as Read<string>,
    yesNo: (key: string) => read(key, 'yes_no') as Read<boolean>,
    cents(key: string): Read<number> {
      const r = read(key, 'money') as Read<number>;
      return r.ok ? { ok: true, value: toCents(r.value) } : r;
    },
    /** The number of items the client gave must match what is recorded, or nothing is added up. */
    items(countKey: string, prefix: string, name: string): Items {
      const count = read(countKey, 'count') as Read<number>;
      if (!count.ok) return count;
      const extra = [...active.keys()].filter((k) => k.startsWith(`${prefix}[`) && Number(/\[(\d+)\]/.exec(k)?.[1]) >= count.value).sort();
      if (extra.length > 0) {
        const need = { id: `count:${prefix}`, text: `More ${name} recorded than the ${count.value} the client counted. Which is right?`, facts: [countKey, ...extra] };
        return { ok: false, need };
      }
      return { ok: true, indexes: Array.from({ length: count.value }, (_, i) => i) };
    },
    used: (keys: Iterable<string>) =>
      [...new Set(keys)]
        .flatMap((k) => active.get(k) ?? [])
        .map((f) => ({ key: f.key, factId: f.id, source: f.source, uncertain: f.source.type === 'document' && f.source.confidence < MIN_CONFIDENCE }))
        .sort((a, b) => (a.key < b.key ? -1 : 1)),
  };
}

export type FactReader = ReturnType<typeof factReader>;
