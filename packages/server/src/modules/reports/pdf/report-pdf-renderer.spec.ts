import fontkit from '@pdf-lib/fontkit';
import { describe, expect, it } from 'bun:test';
import { REPORT_MESSAGES, type ReportResult, type ReportRow } from '@reflex/shared';
import { PDFDict, PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import { pdfFontBytes, plainFontkit } from './pdf-fonts';
import { ReportPdfRenderer } from './report-pdf-renderer';

const renderer = new ReportPdfRenderer('Europe/Moscow');

/** Байты первого встроенного TrueType-шрифта (`/FontFile2`) документа. */
function fontFile2(doc: PDFDocument): Uint8Array {
  for (const [, object] of doc.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFDict)) continue;
    const ref = object.get(PDFName.of('FontFile2'));
    if (ref) return decodePDFRawStream(doc.context.lookup(ref) as PDFRawStream).decode();
  }
  throw new Error('No /FontFile2 in document');
}

function report(rowCount: number): ReportResult {
  const rows: ReportRow[] = Array.from({ length: rowCount }, (_, index) => ({
    kind: 'data',
    cells: {
      at: { text: '13.10.2026 09:07:15' },
      persona: { text: `Ёлкина-Щукина Юлия Эдуардовна ${index}`, tone: index % 2 ? 'muted' : 'default' },
      outcome: { text: 'Прошёл, дверь открыта', tone: 'success' },
    },
  }));
  return {
    reportType: 'passages',
    title: REPORT_MESSAGES.types.passages.title,
    subtitle: [REPORT_MESSAGES.periodLine('2026-10-01', '2026-10-13')],
    period: { from: '2026-10-01', to: '2026-10-13' },
    generatedAt: '2026-10-13T11:05:00.000Z',
    orientation: 'landscape',
    kpis: [{ label: REPORT_MESSAGES.passages.kpis.passages, value: String(rowCount) }],
    sections: [
      {
        kind: 'table',
        id: 'passages',
        columns: [
          { key: 'at', title: 'Дата и время', kind: 'datetime', weight: 2 },
          { key: 'persona', title: 'Сотрудник', kind: 'text', weight: 3 },
          { key: 'outcome', title: 'Итог', kind: 'status', weight: 2 },
        ],
        rows,
      },
    ],
    notes: [{ tone: 'warning', text: REPORT_MESSAGES.passages.noDirectionNote }],
    truncated: false,
    rowCount,
  };
}

describe('ReportPdfRenderer', () => {
  it('PDF открывается обратно, страниц ожидаемо, метаданные из словаря', async () => {
    const { bytes, pageCount } = await renderer.render(report(300), { operatorName: 'Иванов И. И.' });
    const loaded = await PDFDocument.load(bytes, { updateMetadata: false });
    expect(pageCount).toBeGreaterThan(1);
    expect(loaded.getPageCount()).toBe(pageCount);
    const [width, height] = [loaded.getPage(0).getWidth(), loaded.getPage(0).getHeight()];
    expect([width, height]).toEqual([842, 595]);
    expect(loaded.getTitle()).toBe(REPORT_MESSAGES.types.passages.title);
    expect(loaded.getAuthor()).toBe(REPORT_MESSAGES.pdf.author);
    expect(loaded.getProducer()).toBe(REPORT_MESSAGES.pdf.producer);
    expect(loaded.getCreationDate()?.toISOString()).toBe('2026-10-13T11:05:00.000Z');
  });

  it('пустой отчёт — одна страница', async () => {
    const { bytes, pageCount } = await renderer.render(report(0), { operatorName: 'Иванов И. И.' });
    expect(pageCount).toBe(1);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
  });

  it('шрифт встроен в документ (/FontFile2), текст извлекаем (/ToUnicode)', async () => {
    const { bytes } = await renderer.render(report(5), { operatorName: 'Иванов И. И.' });
    expect(Buffer.from(bytes).includes('/FontFile2')).toBe(true);
    expect(Buffer.from(bytes).includes('/ToUnicode')).toBe(true);
  });

  it('подмножество шрифта в PDF цело: контуры букв совпадают с исходным шрифтом', async () => {
    // Порядок глифов подмножества: 0 — .notdef, дальше — в порядке первого появления в тексте.
    const phrase = 'Проходы за период Сотрудников Дверей ыщъэюяЁё 0123456789 «…» — № Office';
    const unique = [...new Set(phrase)];
    for (const bytes of [pdfFontBytes().regular, pdfFontBytes().bold]) {
      const doc = await PDFDocument.create();
      doc.registerFontkit(plainFontkit);
      const font = await doc.embedFont(bytes, { subset: true });
      doc.addPage().drawText(phrase, { font, size: 12 });
      const saved = await PDFDocument.load(await doc.save());

      const original = fontkit.create(Buffer.from(bytes));
      const subset = fontkit.create(Buffer.from(fontFile2(saved)));
      unique.forEach((char, index) => {
        const expected = pathCommands(original.glyphForCodePoint(char.codePointAt(0)!).path);
        expect(`${char}:${pathCommands(subset.getGlyph(index + 1).path)}`).toBe(`${char}:${expected}`);
      });
    }
  });

  it('в шрифтах PDF нет глифов нечётной длины (иначе fontkit портит подмножество)', () => {
    const bytes = pdfFontBytes();
    for (const file of [bytes.regular, bytes.bold, bytes.symbols]) {
      const font = fontkit.create(Buffer.from(file)) as unknown as { numGlyphs: number; loca: { offsets: number[] } };
      const odd = Array.from({ length: font.numGlyphs }, (_, gid) => font.loca.offsets[gid + 1]! - font.loca.offsets[gid]!).filter(
        (length) => length % 2 !== 0,
      );
      expect(odd).toHaveLength(0);
    }
  });

  it('у кириллицы нет нулевых глифов — «тофу» не будет', async () => {
    const doc = await PDFDocument.create();
    doc.registerFontkit(plainFontkit);
    for (const bytes of [pdfFontBytes().regular, pdfFontBytes().bold]) {
      const font = await doc.embedFont(bytes, { subset: true });
      // Hex-строка — по 4 символа на глиф; '0000' — glyph id 0 (.notdef).
      const hex = font.encodeText('Ёжик съел щи «…» — №').toString().replace(/[<>]/g, '');
      const glyphs = hex.match(/.{4}/g) ?? [];
      expect(glyphs.length).toBeGreaterThan(0);
      expect(glyphs).not.toContain('0000');
    }
  });
});

/** Число команд контура: в типах `@pdf-lib/fontkit` у `Path` нет `commands`, в рантайме есть. */
function pathCommands(path: unknown): number {
  return (path as { commands: unknown[] }).commands.length;
}
