import type { tax } from '@cpagent/contracts';
import type { ConfirmationId } from './confirmations.ts';
import type { FactReader, Need } from './facts.ts';
import type { LineId, SourceId, YearRules } from './years/2026.ts';

export type LineSpec = {
  rule: string;
  /** Where the rule is published: [source, section]. */
  cite: Array<[SourceId, string]>;
  facts?: string[];
  /** The lines the value is worked out from. If one has no value, neither has this line. */
  uses?: LineId[];
  assumes?: ConfirmationId[];
  /** What is missing for this line itself. */
  needs?: Array<Need | null | undefined | false>;
  /** Called only when nothing is missing. Whole dollars. */
  value: () => number;
  /** For a line that is not an amount: why it has no value. */
  notAnAmount?: string;
  payers?: tax.PayerRow[];
};

/**
 * The lines computed so far. It keeps the two promises of the engine: a line that uses a line
 * without a value has none itself, and a line names every assumption it rests on.
 */
export function createSheet(year: YearRules, reader: FactReader) {
  const lines = new Map<LineId, tax.TaxLine>();
  const needs = new Map<string, Need>();

  const lineOf = (id: LineId): tax.TaxLine => {
    const line = lines.get(id);
    if (!line) throw new Error(`line ${id} is used before it is computed`);
    return line;
  };

  return {
    /** The value of a computed line. Only for lines named in `uses`, or checked with has(). */
    get(id: LineId): number {
      const { value } = lineOf(id);
      if (value === null) throw new Error(`line ${id} has no value`);
      return value;
    },
    has: (id: LineId) => lineOf(id).value !== null,
    put(id: LineId, spec: LineSpec): void {
      if (lines.has(id)) throw new Error(`line ${id} is computed twice`);
      const own = (spec.needs ?? []).filter((n): n is Need => Boolean(n));
      for (const n of own) needs.set(n.id, n);
      const used = (spec.uses ?? []).map(lineOf);
      const without = used.filter((l) => l.value === null);
      const needed = [...new Set([...own.map((n) => n.id), ...without.flatMap((l) => l.needs)])].sort();
      const missing = needed.length > 0;
      const reason = [
        ...own.map((n) => n.text),
        ...(without.length > 0 ? [`Needs ${without.map((l) => `${l.form === '1040' ? '' : 'Schedule B '}line ${l.line}`).join(', ')}, which could not be computed.`] : []),
      ].join(' ');
      const value = missing || spec.notAnAmount !== undefined ? null : spec.value();
      if (value !== null && !(Number.isInteger(value) && value >= 0)) throw new Error(`line ${id} is not a whole amount`);
      const assumptions: string[] = value === null ? [] : (spec.assumes ?? []);
      const [form, line] = id.split('.') as [tax.TaxForm, string];
      lines.set(id, {
        id,
        form,
        line,
        label: year.labels[id],
        value,
        reason: missing ? reason : (spec.notAnAmount ?? null),
        rule: missing ? null : spec.rule,
        citations: spec.cite.map(([source, section]) => ({ source, section })),
        facts: (spec.facts ?? []).filter(reader.has),
        lines: spec.uses ?? [],
        assumptions,
        restsOn: value === null ? [] : [...new Set([...assumptions, ...used.flatMap((l) => l.restsOn)])].sort(),
        needs: needed,
        ...(spec.payers ? { payers: spec.payers } : {}),
      });
    },
    lines: () => [...lines.values()],
    needs: (): tax.TaxNeed[] =>
      [...needs.values()]
        .map((n) => ({ ...n, lines: [...lines.values()].filter((l) => l.needs.includes(n.id)).map((l) => l.id) }))
        .sort((a, b) => (a.id < b.id ? -1 : 1)),
  };
}
