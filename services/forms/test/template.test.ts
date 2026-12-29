import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PDFDict, PDFDocument, PDFName } from 'pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadTemplates, type Templates } from '../src/template.ts';
import { FORMS_2026 } from '../src/years/2026.ts';
import { readBack } from './helpers.ts';

let templates: Templates;
beforeAll(async () => {
  templates = await loadTemplates(FORMS_2026);
});
const f = FORMS_2026['1040'];
const b = FORMS_2026.schedule_b;

describe('the official forms', () => {
  it('are the very files the field names were checked on', async () => {
    for (const form of [f, b]) {
      const bytes = await readFile(new URL(`../templates/${form.file}`, import.meta.url));
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(form.sha256);
    }
  });

  it('have every field the map names, and no field is used twice', async () => {
    const { status, lines, checking, savings, title: _t, created: _c, file: _f, sha256: _s, zeroOn: _z, ...single } = f;
    const texts = [...Object.values(single), ...Object.values(lines)];
    const checks = [...Object.values(status), checking, savings];
    const filled = await readBack(await templates['1040'].fill({ texts: texts.map((field) => ({ field, text: '7' })), checks }));
    expect(Object.keys(filled.texts).sort()).toEqual([...new Set(texts)].sort());
    expect(texts).toHaveLength(new Set(texts).size);
    expect(filled.checks.sort()).toEqual([...checks].sort());
    const onB = [b.names, b.taxpayerId, ...Object.values(b.lines), ...b.interest.flat(), ...b.dividends.flat()];
    expect(onB).toHaveLength(new Set(onB).size);
    expect(Object.keys((await readBack(await templates.schedule_b.fill({ texts: onB.map((field) => ({ field, text: '7' })), checks: [] }))).texts)).toHaveLength(onB.length);
  });

  it('come out without the hidden copy and the signature that would hide or question what is filled in', async () => {
    const doc = await PDFDocument.load(await templates['1040'].fill({ texts: [], checks: [] }));
    expect(doc.getForm().hasXFA()).toBe(false);
    expect(doc.catalog.has(PDFName.of('Perms'))).toBe(false);
    expect(doc.catalog.lookup(PDFName.of('Names'), PDFDict).has(PDFName.of('JavaScript'))).toBe(false);
  });

  it('never keep anything of the return filled in before', async () => {
    await templates['1040'].fill({ texts: [{ field: f.taxpayerId, text: '123456789' }], checks: [f.status.single] });
    expect(await readBack(await templates['1040'].fill({ texts: [], checks: [] }))).toEqual({ texts: {}, checks: [] });
  });
});

describe('text on a form', () => {
  it('drops only what the font cannot show', () => {
    const { printable } = templates['1040'];
    expect(printable('  José   Müller ')).toBe('José Müller');
    expect(printable('Nguyễn')).toBe('Nguyên'.normalize('NFKD').replace(/\p{M}/gu, ''));
    expect(printable('王小明')).toBeNull();
  });

  it('gets smaller to fit, and is refused rather than cut off', () => {
    const { sizeFor } = templates['1040'];
    expect(sizeFor(f.firstName, 'Robin')).toBe(9);
    const small = sizeFor(f.firstName, 'Maximiliana Alexandrina Wilhelmina Bartholomea')!;
    expect(small).toBeLessThan(9);
    expect(small).toBeGreaterThanOrEqual(6);
    expect(sizeFor(f.firstName, 'x'.repeat(120))).toBeNull();
  });
});
