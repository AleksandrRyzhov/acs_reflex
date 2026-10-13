import { beforeAll, describe, expect, it } from 'bun:test';
import { REPORT_MESSAGES } from '@reflex/shared';
import { PDFDocument } from 'pdf-lib';
import { pdfFontBytes, plainFontkit } from './pdf-fonts';
import { PdfText } from './pdf-text';

/** Номера глифов строки в hex-кодировке pdf-lib: по 4 символа на глиф. */
function glyphIds(hex: string): string[] {
  return hex.replace(/[<>]/g, '').match(/.{4}/g) ?? [];
}

describe('PdfText — запасной шрифт для знаков, которых нет в Noto Sans', () => {
  let text: PdfText;

  beforeAll(async () => {
    const doc = await PDFDocument.create();
    doc.registerFontkit(plainFontkit);
    const bytes = pdfFontBytes();
    text = new PdfText(
      {
        regular: await doc.embedFont(bytes.regular, { subset: true }),
        bold: await doc.embedFont(bytes.bold, { subset: true }),
        symbols: await doc.embedFont(bytes.symbols, { subset: true }),
      },
      bytes,
    );
  });

  it('стрелка направления («Снаружи → Офис») — запасным шрифтом, без пустого квадрата', () => {
    const movement = REPORT_MESSAGES.movement(null, 'Офис');
    for (const bold of [false, true]) {
      const runs = text.runs(movement, bold);
      expect(runs.map((run) => run.text)).toEqual(['Снаружи ', '→', ' Офис']);
      expect(runs.map((run) => run.font)).toEqual([
        bold ? text.fonts.bold : text.fonts.regular,
        text.fonts.symbols,
        bold ? text.fonts.bold : text.fonts.regular,
      ]);
      for (const run of runs) expect(glyphIds(run.font.encodeText(run.text).toString())).not.toContain('0000');
    }
  });

  it('кириллица и знаки Noto Sans — одним куском основного шрифта', () => {
    expect(text.runs('Ёжик съел щи «…» — № 3', false)).toEqual([{ font: text.fonts.regular, text: 'Ёжик съел щи «…» — № 3' }]);
  });

  it('ширина — сумма ширин кусков, как они рисуются', () => {
    const runs = text.runs('Снаружи → Офис', false);
    const sum = runs.reduce((total, run) => total + run.font.widthOfTextAtSize(run.text, 9), 0);
    expect(text.width('Снаружи → Офис', 9, false)).toBe(sum);
  });

  it('символа нет ни в одном шрифте — остаётся в основном', () => {
    expect(text.runs('А😀', false)).toEqual([{ font: text.fonts.regular, text: 'А😀' }]);
  });
});
