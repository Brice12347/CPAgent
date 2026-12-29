/**
 * Writes made-up tax forms to .dev/sample-forms, to try the upload screens with. The stand-in
 * reader knows them by a mark at the start of the file, and gives no values for any other file.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { DEV_DIR } from './services.ts';

const FORMS: Record<string, { mark: string; title: string; lines: string[] }> = {
  'w2.pdf': { mark: 'w2', title: 'Form W-2, 2026 (made up)', lines: ['c  Employer: Harbor & Pine Outfitters', 'b  EIN: 12-3456789', '1  Wages: 58,240.00', '2  Federal income tax withheld: 6,115.32'] },
  '1099-int.pdf': { mark: '1099-int', title: 'Form 1099-INT, 2026 (made up)', lines: ['Payer: First Harbor Bank', '1  Interest income: 312.48'] },
  '1099-div.pdf': { mark: '1099-div', title: 'Form 1099-DIV, 2026 (made up)', lines: ['Payer: Pinecone Index Fund', '1a  Total ordinary dividends: 84.20', '1b  Qualified dividends: 61.10 (hard to read)'] },
  'three-forms.pdf': { mark: 'mixed', title: 'W-2, 1099-INT and 1099-DIV, 2026 (made up)', lines: ['The three sample forms in one file.'] },
  'not-a-tax-form.pdf': { mark: 'none', title: 'A letter (made up)', lines: ['Not a tax form, so it cannot be read.'] },
};

/** The smallest PDF a viewer opens: one page of text. */
function pdf(mark: string, title: string, lines: string[]): Buffer {
  const escaped = (s: string) => s.replace(/[\\()]/g, '\\$&');
  const text = `BT /F1 18 Tf 72 720 Td (${escaped(title)}) Tj /F1 12 Tf ${lines.map((l) => `0 -28 Td (${escaped(l)}) Tj`).join(' ')} ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = `%PDF-1.4\n% cpagent-sample:${mark}\n`;
  const at = objects.map((o, i) => {
    const offset = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return offset;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

const dir = new URL('sample-forms/', DEV_DIR);
await mkdir(dir, { recursive: true });
for (const [name, f] of Object.entries(FORMS)) await writeFile(new URL(name, dir), pdf(f.mark, f.title, f.lines));
console.log(`Wrote ${Object.keys(FORMS).length} sample forms to .dev/sample-forms`);
