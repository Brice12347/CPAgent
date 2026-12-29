import { readFile } from 'node:fs/promises';
import { PDFDict, PDFDocument, PDFName, StandardFonts } from 'pdf-lib';
import type { PDFFont } from 'pdf-lib';
import type { tax } from '@cpagent/contracts';
import type { YearForms } from './years/2026.ts';

const ROOT = 'topmostSubform[0].';
const SIZE = 9;
/** Smaller than this is hard to read on paper. */
const SMALLEST = 6;
/** The room pdf-lib leaves at the sides of a field, and a little more. */
const MARGIN = 5;

export type Text = { field: string; text: string };
export type Marks = { texts: Text[]; checks: string[] };

/** One official form, read once when the service starts. */
export type Template = {
  /** The text as the form can show it, or null when it has letters the form's font lacks. */
  printable(text: string): string | null;
  /** The size at which a text fits its field, or null when it is too long for it. */
  sizeFor(field: string, text: string): number | null;
  /** The official form with these texts and marks. Everything else on it stays as the IRS made it. */
  fill(marks: Marks): Promise<Uint8Array>;
};

/** Opens the form for filling. */
async function open(bytes: Uint8Array): Promise<PDFDocument> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  // The same fields a second time, in a format only Adobe programs read, would show the form empty.
  doc.catalog.lookup(PDFName.of('AcroForm'), PDFDict).delete(PDFName.of('XFA'));
  // Adobe's signature on the empty form. It no longer holds once a field is filled, and would only cause a warning.
  doc.catalog.delete(PDFName.of('Perms'));
  // Scripts for that second copy, which could ask for a newer version of the program.
  doc.catalog.lookupMaybe(PDFName.of('Names'), PDFDict)?.delete(PDFName.of('JavaScript'));
  return doc;
}

function printableIn(font: PDFFont) {
  const known = new Set(font.getCharacterSet());
  const shows = (s: string) => [...s].every((c) => known.has(c.codePointAt(0)!));
  return (text: string): string | null => {
    const plain = text.normalize('NFC').replace(/\s+/g, ' ').trim();
    if (shows(plain)) return plain;
    // An accent the font lacks is dropped, as the IRS does with all of them.
    const bare = plain.normalize('NFKD').replace(/\p{M}/gu, '');
    return shows(bare) ? bare : null;
  };
}

async function load(file: string): Promise<Template> {
  const bytes = new Uint8Array(await readFile(new URL(`../templates/${file}`, import.meta.url)));
  const empty = await open(bytes);
  const font = await empty.embedFont(StandardFonts.HelveticaBold);
  const width = (field: string) => empty.getForm().getTextField(ROOT + field).acroField.getWidgets()[0]!.getRectangle().width - MARGIN;
  function sizeFor(field: string, text: string): number | null {
    const size = Math.min(SIZE, Math.floor((width(field) / font.widthOfTextAtSize(text, 1)) * 10) / 10);
    return size >= SMALLEST ? size : null;
  }
  return {
    printable: printableIn(font),
    sizeFor,
    async fill({ texts, checks }) {
      const doc = await open(bytes);
      const form = doc.getForm();
      for (const { field, text } of texts) {
        const box = form.getTextField(ROOT + field);
        box.setText(text);
        // A field divided into cells sets its own size.
        if (!box.isCombed()) box.setFontSize(sizeFor(field, text) ?? SMALLEST);
      }
      for (const field of checks) form.getCheckBox(ROOT + field).check();
      form.updateFieldAppearances(await doc.embedFont(StandardFonts.HelveticaBold));
      return doc.save({ updateFieldAppearances: false });
    },
  };
}

export type Templates = Record<tax.TaxForm, Template>;
export async function loadTemplates(year: YearForms): Promise<Templates> {
  const [form1040, scheduleB] = await Promise.all([load(year['1040'].file), load(year.schedule_b.file)]);
  return { '1040': form1040, schedule_b: scheduleB };
}
