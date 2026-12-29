import { interview, type cases, type forms, type tax, type vault } from '@cpagent/contracts';
import type { Marks, Template, Templates } from './template.ts';
import type { YearForms } from './years/2026.ts';

/** A private detail that goes in a field once the file is made. Until then only its id is known. */
export type Secret = { id: string; into: (value: string) => Partial<Marks> };
export type Plan = { form: tax.TaxForm; marks: Marks; secrets: Secret[]; info: forms.FilledForm };

type Input = { year: YearForms; templates: Templates; facts: readonly cases.Fact[]; computed: tax.ComputedReturn; identifiers: readonly vault.IdentifierSummary[] };

const NOT_ASKED = 'The interview does not ask.';
const amount = (n: number) => n.toLocaleString('en-US');
const hyphened = (id: string) => `${id.slice(0, 3)}-${id.slice(3, 5)}-${id.slice(5)}`;
const listed = (lines: readonly string[]) => `${lines.length === 1 ? 'Line' : 'Lines'} ${lines.join(', ')}`;

/** Collects what goes on one form. Whatever cannot go on it is named with the reason, and never written in part. */
function sheet(template: Template) {
  const marks: Marks = { texts: [], checks: [] };
  const blanks: forms.Blank[] = [];
  const blank = (where: string, why: string) => void blanks.push({ where, why });
  return {
    marks,
    blanks,
    blank,
    check: (field: string) => void marks.checks.push(field),
    amount: (field: string, n: number) => void marks.texts.push({ field, text: amount(n) }),
    text(field: string, where: string, value: unknown, missing = 'Nothing is on file.') {
      if (typeof value !== 'string' || !value.trim()) return blank(where, missing);
      const text = template.printable(interview.capitalized(value));
      if (text === null) return blank(where, 'It has letters the form cannot show. Write it in by hand.');
      if (template.sizeFor(field, text) === null) return blank(where, 'It is too long for its box. Write it in by hand.');
      marks.texts.push({ field, text });
    },
  };
}
type Sheet = ReturnType<typeof sheet>;

/** The amounts of one form, and why the others are blank. */
function putLines(s: Sheet, form: tax.TaxForm, fields: Readonly<Record<string, string>>, zeroOn: readonly string[], r: tax.ComputedReturn) {
  const lines = r.lines.filter((l) => l.form === form);
  let zeros = 0;
  for (const l of lines) {
    const field = fields[l.line];
    if (l.value === null || !field) continue;
    if (l.value !== 0 || zeroOn.includes(l.line)) s.amount(field, l.value);
    else zeros++;
  }
  for (const need of r.needs) {
    const empty = lines.filter((l) => need.lines.includes(l.id) && !l.payers?.length).map((l) => l.line);
    if (empty.length > 0) s.blank(listed(empty), need.text);
  }
  if (zeros > 0) s.blank(zeros === 1 ? '1 line that is $0' : `${zeros} lines that are $0`, zeroOn.length > 0 ? 'Left blank, as on paper. Only the main totals show a 0.' : 'Left blank, as on paper.');
}

export function planForms({ year, templates, facts, computed, identifiers }: Input): Plan[] {
  const values = Object.fromEntries(facts.filter((f) => f.status === 'active').map((f) => [f.key, f.value]));
  const status = values['filing.status'];
  const joint = status === 'married_filing_jointly';
  const onFile = (subject: string, ...kinds: string[]) => identifiers.find((i) => i.subject === subject && kinds.includes(i.kind));
  const taxpayerId = onFile('taxpayer', 'ssn', 'itin');
  const lineValue = (id: string) => computed.lines.find((l) => l.id === id)?.value ?? null;

  // ---- Form 1040 ----

  const f = year['1040'];
  const s = sheet(templates['1040']);
  const secrets: Secret[] = [];
  const taxpayerNumber = (field: string, where: string, subject: string) => {
    const id = onFile(subject, 'ssn', 'itin');
    if (id) secrets.push({ id: id.id, into: (text) => ({ texts: [{ field, text }] }) });
    else s.blank(where, 'Nothing is on file.');
  };
  s.text(f.firstName, 'First name', values['taxpayer.first_name']);
  s.text(f.lastName, 'Last name', values['taxpayer.last_name']);
  taxpayerNumber(f.taxpayerId, 'Social security number', 'taxpayer');
  if (joint) {
    s.text(f.spouseFirstName, "Spouse's first name", values['spouse.first_name']);
    s.text(f.spouseLastName, "Spouse's last name", values['spouse.last_name']);
    taxpayerNumber(f.spouseId, "Spouse's social security number", 'spouse');
  }
  s.text(f.street, 'Street address', values['address.street']);
  s.text(f.city, 'City', values['address.city']);
  s.text(f.state, 'State', typeof values['address.state'] === 'string' ? values['address.state'].toUpperCase() : null);
  s.text(f.zip, 'ZIP code', values['address.zip']);
  if (/(?:\b(?:apt|apartment|unit|suite|ste)\b|#)/i.test(String(values['address.street'] ?? ''))) s.blank('Apt. no.', 'It is in the street address, as the client gave it.');
  if (typeof status === 'string' && Object.hasOwn(f.status, status)) s.check(f.status[status as keyof typeof f.status]);
  else s.blank('Filing status', 'Nothing is on file.');
  if (status === 'married_filing_separately') s.blank("Spouse's name and social security number", NOT_ASKED);
  if (status === 'head_of_household' || status === 'qualifying_surviving_spouse') s.blank('Name of the qualifying child, if not a dependent', NOT_ASKED);
  if (values['dependents.any'] !== false) s.blank('Dependents', values['dependents.any'] === true ? 'The client said someone may qualify. The interview does not ask who.' : 'Nothing is on file.');
  if (status === 'married_filing_separately' || status === 'head_of_household') s.blank('Check box under Dependents, about living apart from the spouse', NOT_ASKED);
  s.text(f.occupation, 'Occupation', values['taxpayer.occupation']);
  if (joint) s.blank("Spouse's occupation", NOT_ASKED);

  putLines(s, '1040', f.lines, f.zeroOn, computed);

  const refund = lineValue('1040.35a');
  const bank = { routing: onFile('refund', 'bank_routing'), account: onFile('refund', 'bank_account'), type: onFile('refund', 'bank_account_type') };
  let bankAccount = false;
  if (refund === null) s.blank('Lines 35b to 35d, the refund account', 'It goes in once there is a refund.');
  else if (refund > 0) {
    if (values['refund.direct_deposit'] !== true) s.blank('Lines 35b to 35d, the refund account', values['refund.direct_deposit'] === false ? 'The client did not want direct deposit.' : 'Nothing is on file.');
    else if (!bank.routing || !bank.account || !bank.type) s.blank('Lines 35b to 35d, the refund account', 'It is not complete under Private details, so no part of it is filled in.');
    else {
      bankAccount = true;
      secrets.push(
        { id: bank.routing.id, into: (text) => ({ texts: [{ field: f.routing, text }] }) },
        { id: bank.account.id, into: (text) => ({ texts: [{ field: f.account, text }] }) },
        { id: bank.type.id, into: (type) => ({ checks: [type === 'savings' ? f.savings : f.checking] }) },
      );
    }
  }
  s.blank('Digital assets, and citizenship or work authorization', `Form 1040 needs a yes or a no to both. ${NOT_ASKED}`);
  s.blank('Main home in the U.S., and Presidential Election Campaign', NOT_ASKED);
  s.blank('Lines 12a to 12d', lineValue('1040.12e') === null ? NOT_ASKED : `${NOT_ASKED} Line 12e assumes that none of them applies.`);
  s.blank('Lines 1i, 4a, 5a and 6a, and the other check boxes beside the lines', 'CPAgent does not work them out.');
  s.blank('Signatures, dates, phone, email and Identity Protection PINs', 'For you and the client.');
  s.blank('Third party designee and paid preparer', 'For you.');
  if (computed.scheduleB.required === null) s.blank('Schedule B', computed.scheduleB.reason);
  const plans: Plan[] = [
    { form: '1040', marks: s.marks, secrets, info: { form: '1040', title: f.title, created: f.created, blanks: s.blanks, shows: { taxpayerId: Boolean(taxpayerId || (joint && onFile('spouse', 'ssn', 'itin'))), bankAccount } } },
  ];

  // ---- Schedule B ----

  if (computed.scheduleB.required) {
    const b = year.schedule_b;
    const sb = sheet(templates.schedule_b);
    const people = [['taxpayer.first_name', 'taxpayer.last_name'], ...(joint ? [['spouse.first_name', 'spouse.last_name']] : [])].map((keys) => keys.map((k) => values[k]));
    const names = people.flat().every((n) => typeof n === 'string' && n.trim()) ? people.map((p) => p.map((n) => interview.capitalized(String(n).trim())).join(' ')).join(' and ') : null;
    sb.text(b.names, 'Names shown on the return', names, 'A first or a last name is missing.');
    const secret: Secret[] = taxpayerId ? [{ id: taxpayerId.id, into: (value) => ({ texts: [{ field: b.taxpayerId, text: hyphened(value) }] }) }] : [];
    if (!taxpayerId) sb.blank('Social security number', 'Nothing is on file.');
    for (const [line, rows, where] of [['1', b.interest, 'interest'], ['5', b.dividends, 'dividends']] as const) {
      const payers = computed.lines.find((l) => l.id === `schedule_b.${line}`)?.payers ?? [];
      if (payers.length > rows.length) {
        sb.blank(`Line ${line}, the payers of ${where}`, `There are ${payers.length}, and the form has room for ${rows.length}. Attach a list of all of them.`);
        continue;
      }
      payers.forEach((p, i) => {
        const [name, money] = rows[i]!;
        sb.text(name, `Line ${line}, the name of payer ${i + 1}`, p.payer, computed.needs.find((n) => n.facts.some((k) => k.endsWith('.payer') && p.facts.includes(k)))?.text);
        sb.amount(money, p.amount);
      });
    }
    sb.blank('Line 7b, the countries', 'It depends on the answer to line 7a.');
    putLines(sb, 'schedule_b', b.lines, b.zeroOn, computed);
    plans.push({ form: 'schedule_b', marks: sb.marks, secrets: secret, info: { form: 'schedule_b', title: b.title, created: b.created, blanks: sb.blanks, shows: { taxpayerId: Boolean(taxpayerId), bankAccount: false } } });
  }
  return plans;
}
