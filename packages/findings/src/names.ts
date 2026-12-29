import type { documents } from '@cpagent/contracts';

/** How forms, boxes and amounts are named, in both apps and in the summary. */

type TaxForm = documents.DocumentForm;

const KINDS: Record<documents.FormKind, string> = { w2: 'W-2', '1099_int': '1099-INT', '1099_div': '1099-DIV' };

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
export const shown = (value: string | number) => (typeof value === 'number' ? dollars.format(value) : value);

export const isName = (field: string) => field === 'employer_name' || field === 'payer';

export function formTitle(form: TaxForm): string {
  const name = form.items.find((i) => isName(i.field))?.value;
  return typeof name === 'string' ? `${KINDS[form.kind]} from ${name}` : KINDS[form.kind];
}

/** "W-2 box 1" is "Box 1" under the title of its form. */
export const boxName = (box: string) => box.replace(/^(?:W-2|1099-[A-Z]+),?\s*/, '').replace(/^./, (c) => c.toUpperCase());

/** The reader's own names, such as "SocialSecurityTips", are written as words. */
const inWords = (name: string) => (/^[A-Za-z0-9]+$/.test(name) && /[a-z][A-Z]/.test(name) ? name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase() : name);
export const notReadText = (n: documents.NotRead) => `${n.form}${n.box ? `, ${inWords(n.box)}` : ''}${n.amount === null ? '' : `: ${shown(n.amount)}`}`;

export const isBusy = (d: Pick<documents.Document, 'status'>) => d.status === 'uploaded' || d.status === 'scanning' || d.status === 'reading';
