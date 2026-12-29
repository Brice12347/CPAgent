import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { documents } from '@cpagent/contracts';
import { HttpError } from '@cpagent/service-kit';
import type { AnalyzedDocument } from '../src/mapping.ts';
import { createHarness, interest, w2, type Harness } from './harness.ts';

/**
 * Plays a client, a CPA, the interview and an unreliable network against the documents service and
 * the real case service, with made-up papers. The people tell the truth about what they are shown.
 * After every step, whatever happened:
 * - each amount from a document is under its own employer or payer, and with no other form's amounts;
 * - no paper is counted twice;
 * - the case holds all accepted boxes of a form, or none;
 * - what the documents service says is recorded is what the case holds.
 * At the end every form can still be accepted or rejected.
 *
 * For a longer search: RANDOM_CASES=100 RANDOM_FROM=1 npx vitest run test/random.test.ts
 */

/** The same numbers on every run, so a failure can be repeated. */
function random(seed: number) {
  const next = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  return { chance: (p: number) => next() < p, upTo: (n: number) => Math.floor(next() * n), pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]! };
}

type Paper = { name: string; /** Clients may type its amounts wrong. Then its name is never misspelled: with both, nothing is left to go by. */ slips: boolean; kind: 'w2' | 'interest'; company: number; amounts: Record<string, number> };
/** One reading of a paper: boxes as the reader returned them, and which of them are wrong. */
type Reading = { paper: Paper; boxes: Record<string, string | number>; wrong: string[] };
type Doc = { id: string; readings: Reading[]; seen: documents.DocumentDetail };

/** The last one of each is misspelled. */
const NAMES = [['Acme Tools', 'Acme', 'ACME TOOLS INC.', 'Acrne Tools'], ['Beta LLC', 'Beta', 'Betta LLC'], ['Harbor Bank', 'First Harbor Bank, N.A.', 'Harbour Bank']];
const EINS = ['11-1111111', '22-2222222', '33-3333333'];
/** As a client may type them: two digits wrong. */
const MISTYPED = ['11-1111189', '22-2222289', '33-3333389'];
const MISREAD = ['11-1111117', '22-2222227', '33-3333338'];
const companyOf = (v: unknown) => [NAMES.findIndex((n) => n.includes(v as string)), EINS.indexOf(v as string), MISREAD.indexOf(v as string), MISTYPED.indexOf(v as string)].find((i) => i >= 0);

const CASES = Number(process.env['RANDOM_CASES'] ?? 5);
const FROM = Number(process.env['RANDOM_FROM'] ?? 1);
let t: Harness;
beforeAll(async () => {
  t = await createHarness();
});
afterAll(() => t.close());

describe('random cases', () => {
  it.each(Array.from({ length: CASES }, (_, i) => FROM + i))('case %i', async (seed) => {
    const r = random(seed * 7919);
    await t.newCase();
    const log: string[] = [];
    // Few papers and employers, so that most of what happens is about the same ones.
    const companies = r.pick([1, 1, 2]);
    const papers = Array.from({ length: r.pick([2, 3]) }, (_, i): Paper => {
      const cents = r.pick([0, 0.48, 0.32]);
      const base = { name: `P${i}`, slips: r.chance(0.3), company: r.upTo(companies) };
      if (r.chance(0.5)) return { ...base, kind: 'interest', amounts: { amount: r.pick([20, 400, 1500]) + cents } };
      return { ...base, kind: 'w2', amounts: { wages: r.pick([1500, 40000, 41000]) + cents, federal_withholding: r.pick([0, 90, 400, 4000]) } };
    });
    /** Papers that nobody can tell apart in whole dollars, with the paper itself. */
    const inDollars = (p: Paper) => JSON.stringify([p.kind, p.company, Object.values(p.amounts).map(Math.round)]);
    const twins = (p: Paper) => papers.filter((x) => inDollars(x) === inDollars(p));
    for (const p of papers) if (twins(p).length > 1) p.slips = false;
    const docs: Doc[] = [];
    /** Which paper the interview is asking about in a place, and which paper each typed amount is from. */
    const asking = new Map<string, Paper>();
    const typedFrom = new Map<string, Paper>();
    let status: 'interviewing' | 'submitted' = 'interviewing';

    const slotOf = (key: string) => key.slice(0, key.lastIndexOf('.'));
    const fieldOf = (key: string) => key.slice(key.lastIndexOf('.') + 1);
    const aName = (p: Paper) => r.pick(NAMES[p.company]!.slice(0, p.slips ? -1 : undefined));
    const nameField = (p: Paper) => (p.kind === 'w2' ? 'employer_name' : 'payer');
    type Fact = Awaited<ReturnType<Harness['facts']>>[number];

    /** The reading a form is of. */
    const readingOfForm = (formId: string) => {
      for (const d of docs) {
        const i = d.seen.forms.findIndex((f) => f.id === formId);
        if (i >= 0) return d.readings[i]!;
      }
      throw new Error('a fact from an unknown form');
    };
    let latest: ReturnType<typeof lookNow> | null = null;
    /** The state after the last change. */
    const look = () => (latest ??= lookNow());
    async function lookNow() {
      const facts = await t.facts();
      const slots = new Map<string, Fact[]>();
      for (const f of facts) if (/\]\./.test(f.key)) slots.set(slotOf(f.key), [...(slots.get(slotOf(f.key)) ?? []), f]);
      const details = await Promise.all(docs.map((d) => t.detail(d.id)));
      /** The papers of the accepted forms in each place. */
      const papersAt = new Map<string, Set<Paper>>();
      const add = (slot: string, p: Paper) => papersAt.set(slot, (papersAt.get(slot) ?? new Set()).add(p));
      for (const [slot, here] of slots) {
        for (const f of here) {
          if (f.source.type !== 'document') continue;
          const reading = readingOfForm(f.source.formId!);
          expect(f.value, `${f.key} is not what its form says\n${log.join('\n')}`).toBe(reading.boxes[fieldOf(f.key)]);
          add(slot, reading.paper);
        }
      }
      // Forms that only matched what was there hold their place too.
      details.forEach((d, n) => d.forms.forEach((f, i) => {
        const key = f.decision === 'accepted' ? f.items.find((x) => x.key)?.key : null;
        if (key && slots.has(slotOf(key))) add(slotOf(key), docs[n]!.readings[i]!.paper);
      }));
      /** The paper a person would say a place is about. */
      const holder = (slot: string) => [...(papersAt.get(slot) ?? [])][0] ?? (slots.has(slot) ? asking.get(slot) : undefined);
      return { facts, slots, details, papersAt, holder };
    }

    /** One turn of the chat about one paper: the client types some of its boxes, or corrects a name. */
    async function chat(about: Paper[] = papers) {
      if (status !== 'interviewing') return;
      const around = t.around;
      t.around = null;
      latest = null;
      const { slots, details, holder, papersAt } = await look();
      const p = r.pick(about);
      const prefix = `income.${p.kind}`;
      const places = [...Array(12).keys()].map((i) => `${prefix}[${i}]`);
      const accepted = new Set(details.flatMap((d) => d.forms.flatMap((f) => (f.decision === 'accepted' ? f.items.flatMap((i) => (i.key ? [slotOf(i.key)] : [])) : []))));
      const known = [...slots.keys()].some((s) => holder(s) === p);
      // The client named the wrong employer, and nothing else yet: the name is corrected.
      const wrong = places.find((s) => slots.has(s) && !papersAt.has(s) && !accepted.has(s) && holder(s) !== p && slots.get(s)!.every((f) => typeof f.value === 'string'));
      if (!known && wrong && r.chance(0.5)) {
        const now: Record<string, string> = { [`${wrong}.${nameField(p)}`]: aName(p) };
        if (slots.get(wrong)!.some((f) => fieldOf(f.key) === 'employer_ein')) now[`${wrong}.employer_ein`] = EINS[p.company]!;
        await t.typed(now);
        asking.set(wrong, p);
        log.push(`  chat: ${wrong} is ${p.name} after all`);
      } else {
        const place = places.find((s) => slots.has(s) && holder(s) === p) ?? places.find((s) => !slots.has(s))!;
        if (!slots.has(place)) asking.set(place, p);
        const round = r.chance(0.4);
        // Now and then the client types from memory, and it is wrong.
        const slip = p.slips && r.chance(0.6) ? 1000 : 0;
        const boxes: Array<[string, string | number]> = [
          [nameField(p), aName(p)],
          ...(p.kind === 'w2' ? [['employer_ein', (r.chance(0.2) ? MISTYPED : EINS)[p.company]!] as [string, string]] : []),
          ...Object.entries(p.amounts).map(([f, v]): [string, number] => [f, (round ? Math.round(v) : v) + slip]),
        ];
        const open = boxes.filter(([f]) => !slots.get(place)?.some((x) => fieldOf(x.key) === f)).slice(0, r.pick([1, 2, 4]));
        for (const [f] of open) if (f in p.amounts) typedFrom.set(`${place}.${f}`, p);
        await t.typed(Object.fromEntries(open.map(([f, v]) => [`${place}.${f}`, v])));
        if (open.length) log.push(`  chat: ${place} is ${p.name}: ${JSON.stringify(Object.fromEntries(open))}`);
      }
      latest = null;
      t.around = around;
    }

    /**
     * One box of a paper may be read wrong, always the same one. If two readings of a paper have no
     * amount in common, no program can tell that they are one paper.
     */
    const badBox = new Map(papers.map((p) => [p, r.pick(['ein', 'wages', 'withheld'])]));
    function readingOf(paper: Paper): Reading {
      const boxes: Record<string, string | number> = { [nameField(paper)]: aName(paper), ...(paper.kind === 'w2' ? { employer_ein: EINS[paper.company]! } : {}), ...paper.amounts };
      const wrong: string[] = [];
      if (paper.kind === 'w2') {
        const what = r.pick(['', '', 'no ein', badBox.get(paper)!]);
        if (what === 'ein') wrong.push('employer_ein'), (boxes['employer_ein'] = MISREAD[paper.company]!);
        if (what === 'no ein') delete boxes['employer_ein'];
        // Without any tax withheld, the wages are the only amount to go by.
        if (what === 'wages' && paper.amounts['federal_withholding']! > 0) wrong.push('wages'), (boxes['wages'] = paper.amounts['wages']! + 50000);
        if (what === 'withheld' && paper.amounts['federal_withholding']! > 0) wrong.push('federal_withholding'), (boxes['federal_withholding'] = paper.amounts['federal_withholding']! + 3);
      }
      return { paper, boxes, wrong };
    }
    const asForm = (x: Reading): AnalyzedDocument =>
      x.paper.kind === 'interest'
        ? interest(x.boxes['payer'] as string, [x.boxes['amount'] as number])
        : w2({ name: x.boxes['employer_name'] as string, ein: (x.boxes['employer_ein'] as string) ?? null, wages: x.boxes['wages'] as number, withheld: x.boxes['federal_withholding'] as number });

    async function upload() {
      if (status !== 'interviewing' || docs.length >= 5) return;
      const readings = Array.from({ length: r.pick([1, 1, 1, 2, 3]) }, () => readingOf(docs.length > 0 && r.chance(0.5) ? r.pick(r.pick(docs).readings).paper : r.pick(papers)));
      const seen = await t.ready(...readings.map(asForm));
      latest = null;
      // Copies of a W-2 that agree in every box became one form.
      const left = readings.filter((x, i) => x.paper.kind !== 'w2' || !x.boxes['employer_ein'] || !readings.slice(0, i).some((y) => JSON.stringify(y.boxes) === JSON.stringify(x.boxes)));
      expect(seen.forms.length, 'forms read').toBe(left.length);
      docs.push({ id: seen.id, readings: left, seen });
      log.push(`file ${docs.length - 1}: ${left.map((x) => `${x.paper.name} ${JSON.stringify(x.boxes)}`).join(' + ')}`);
    }

    /** What an honest person answers for a form, going by the look-alikes they were shown. */
    async function answer(doc: Doc, i: number, shown: documents.LookAlike[], alsoSent: number[]) {
      const { holder } = await look();
      const paper = doc.readings[i]!.paper;
      const forms = new Map(docs.flatMap((d) => d.seen.forms.map((f, n) => [f.id, d.readings[n]!.paper] as const)));
      const same = shown.find((x) => (forms.get(x.ref) ?? holder(x.place!)) === paper)?.ref;
      if (!same) return shown.length === 0 ? {} : { separateFrom: shown.map((x) => x.ref) };
      const sibling = doc.seen.forms.findIndex((f) => f.id === same);
      // "The same as a form nobody has accepted yet": that one goes first.
      if (sibling >= 0 && !(alsoSent.includes(sibling) && sibling < i)) {
        const now = (await t.detail(doc.id)).forms[sibling]!;
        if (now.decision !== 'accepted') return null;
      }
      return { sameAs: same };
    }

    async function send(doc: Doc, forms: Array<Record<string, unknown>>, as: string, trouble: boolean) {
      const about = forms.map((f) => `${doc.seen.forms.findIndex((x) => x.id === f['id'])}${JSON.stringify({ ...f, id: undefined })}`).join(' ');
      const who = `file ${docs.indexOf(doc)} form ${about} by ${as}`;
      // Half of the trouble comes at the write itself, the rest at any call.
      const when = (p: number) => (trouble && r.chance(p) ? (r.chance(0.5) ? 'write' : 1 + r.upTo(6)) : null);
      const [failAt, chatAt] = [when(0.4), when(0.5)];
      const reviewed = forms.map((f) => doc.readings[doc.seen.forms.findIndex((x) => x.id === f['id'])]!.paper);
      const isNow = (at: typeof failAt, path: string) => at === n || (at === 'write' && path.endsWith('/forms'));
      const how = r.pick(['before', 'after', 'case audit', 'documents audit'] as const);
      let n = 0;
      let failed = '';
      t.around = async (call, path) => {
        n++;
        if (isNow(chatAt, path)) await chat(r.chance(0.8) ? reviewed : papers);
        if (failed || !isNow(failAt, path)) return call();
        failed = `${how} call ${n} ${path.replace(/[0-9a-f-]{36}/g, '..')}`;
        if (how === 'case audit') t.caseAudit.failNext = true;
        if (how === 'documents audit') t.audit.failNext = true;
        if (how === 'before') throw new HttpError(502, 'upstream_unavailable');
        const result = await call();
        if (how === 'after') throw new HttpError(502, 'upstream_unavailable');
        return result;
      };
      const res = await t.post(`/documents/${doc.id}/review`, { forms }, as);
      t.around = null;
      latest = null;
      t.caseAudit.failNext = false;
      t.audit.failNext = false;
      log.push(`${who} -> ${res.statusCode} ${res.json().error ?? ''} ${JSON.stringify(res.json().resembles ?? '')}${failed ? ` (failed ${failed})` : ''}`);
      if (!failed) expect(res.statusCode, log.join('\n')).toBeLessThan(500);
      return res;
    }

    async function review(trouble = true) {
      const doc = r.pick(docs);
      if (!doc) return;
      const as = status === 'submitted' ? r.pick(['cpa', 'cpa', 'client']) : r.pick(['client', 'client', 'cpa']);
      // Sometimes the page was opened a while ago.
      if (r.chance(0.35)) doc.seen = await t.detail(doc.id, as);
      const some = doc.seen.forms.map((_, i) => i).filter(() => r.chance(0.6));
      const forms: Array<Record<string, unknown>> = [];
      for (const i of some.length ? some : [0]) {
        const f = doc.seen.forms[i]!;
        // A person drops the box that is wrong, if they notice.
        const drop = r.chance(0.6) ? f.items.filter((x) => doc.readings[i]!.wrong.includes(x.field)).map((x) => x.id) : [];
        const said = await answer(doc, i, f.resembles, some);
        if (said && !r.chance(0.08)) forms.push({ id: f.id, decision: 'accept', drop, ...said });
        else forms.push({ id: f.id, decision: 'reject' });
      }
      const res = await send(doc, forms, as, trouble);
      // Asked: the person answers what is shown now. After a failure: once more, sometimes after noticing a wrong box.
      if (res.statusCode >= 409 && r.chance(0.8)) {
        const again: Array<Record<string, unknown>> = [];
        for (const f of forms) {
          const i = doc.seen.forms.findIndex((x) => x.id === f.id);
          const shown = res.json().formId === f.id ? res.json().resembles : doc.seen.forms[i]!.resembles;
          const said = f.decision === 'accept' ? await answer(doc, i, shown, some) : null;
          const drop = r.chance(0.5) ? doc.seen.forms[i]!.items.filter((x) => doc.readings[i]!.wrong.includes(x.field)).map((x) => x.id) : f.drop;
          again.push(said ? { id: f.id, decision: 'accept', drop, ...said } : f);
        }
        await check();
        await send(doc, again, as, trouble && r.chance(0.3));
      }
    }

    const steps = {
      chat,
      upload,
      review,
      async rejectFile() {
        const doc = r.pick(docs);
        if (!doc || !r.chance(0.3)) return;
        const res = await t.post(`/documents/${doc.id}/reject`, {}, status === 'submitted' ? 'cpa' : 'client');
        latest = null;
        log.push(`file ${docs.indexOf(doc)} rejected -> ${res.statusCode} ${res.json().error ?? ''}`);
      },
      async submit() {
        if (!r.chance(0.25)) return;
        status = status === 'submitted' ? 'interviewing' : 'submitted';
        await t.setStatus(status);
        log.push(`case is ${status}`);
      },
    };

    async function check() {
      const { facts, slots, details, papersAt } = await look();
      const why = (what: string) => `${what}\n${log.join('\n')}\n${JSON.stringify(Object.fromEntries(facts.map((f) => [f.key, `${f.value}${f.source.type === 'document' ? ' (doc)' : ''}`])))}`;
      const places = new Map<Paper, string[]>();
      for (const [slot, here] of slots) {
        const amounts = here.filter((f) => typeof f.value === 'number');
        const about = [...(papersAt.get(slot) ?? [])];
        if (about.length === 0) about.push(asking.get(slot)!);
        if (amounts.length === 0) continue;
        expect(about.length, why(`${slot} holds forms of ${about.map((p) => p.name)}`)).toBe(1);
        places.set(about[0]!, [...(places.get(about[0]!) ?? []), slot]);
        // What was typed here is of the same paper, or of one with the very same amount: nobody can tell those apart.
        for (const f of amounts.filter((x) => x.source.type === 'answer')) {
          const same = typedFrom.get(f.key) === about[0] || Math.round(about[0]!.amounts[fieldOf(f.key)]!) === Math.round(f.value as number);
          expect(same, why(`${f.key} is of ${typedFrom.get(f.key)?.name}, the rest of ${slot} of ${about[0]!.name}`)).toBe(true);
        }
        if (!amounts.some((f) => f.source.type === 'document')) continue;
        for (const f of here) {
          const company = typeof f.value === 'string' ? companyOf(f.value) : undefined;
          if (company !== undefined) expect(company, why(`${f.key} is another employer's`)).toBe(about[0]!.company);
        }
      }
      for (const p of papers) {
        const at = twins(p).flatMap((x) => places.get(x) ?? []);
        expect(at.length, why(`${p.name} is counted twice: ${at}`)).toBeLessThanOrEqual(twins(p).length);
      }

      details.forEach((d) => {
        const inCase = facts.filter((f) => f.source.type === 'document' && f.source.documentId === d.id).map((f) => f.key).sort();
        const said = d.forms.flatMap((f) => f.items.filter((i) => i.status === 'recorded').map((i) => i.key!)).sort();
        expect(said, why(`file ${docs.findIndex((x) => x.id === d.id)}: what the documents service says is recorded`)).toEqual(inCase);
        for (const f of d.forms.filter((x) => x.decision === 'accepted')) {
          for (const i of f.items.filter((x) => x.status !== 'rejected' && x.status !== 'missing')) {
            expect(facts.some((x) => x.key === i.key), why(`${i.key} of an accepted form is missing`)).toBe(true);
          }
        }
      });
    }

    for (let step = 0; step < 14; step++) {
      await steps[r.pick(['chat', 'upload', 'upload', 'review', 'review', 'review', 'review', 'review', 'rejectFile', 'submit'] as const)]();
      await check();
    }

    // Nothing is stuck: without trouble, each form that is left can be accepted or rejected.
    for (const doc of docs) {
      for (let i = 0; i < doc.readings.length; i++) {
        doc.seen = await t.detail(doc.id, 'cpa');
        const f = doc.seen.forms[i]!;
        if (doc.seen.status === 'rejected' || f.decision) continue;
        const said = await answer(doc, i, f.resembles, []);
        const res = await send(doc, [said ? { id: f.id, decision: 'accept', ...said } : { id: f.id, decision: 'reject' }], 'cpa', false);
        expect(res.statusCode, `stuck\n${log.join('\n')}`).toBe(200);
        await check();
      }
    }
  }, 30_000);
});
