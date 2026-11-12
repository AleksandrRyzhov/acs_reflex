import fontkit from '@pdf-lib/fontkit';
import { afterAll, describe, expect, it } from 'bun:test';
import { AppException, REPORT_MESSAGES, type ReportChartSection, type ReportResult, type ReportRow } from '@reflex/shared';
import { PDFDict, PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import { pdfFontBytes, plainFontkit } from './pdf-fonts';
import { layoutChart, pageGeometry } from './pdf-layout';
import { WorkerPool } from '../../../common/workers/worker-pool';
import { BACKGROUND_WORKER_ENTRY } from '../../../common/workers/worker-pool.settings';
import { expectRejects } from '../../../testing/expect-rejects';
import { renderReportPdf, type PdfRenderOptions } from './report-pdf-draw';
import { ReportPdfRenderer } from './report-pdf-renderer';

const TZ = 'Europe/Moscow';
/** Рисование без пула — те же функции, что выполняет фоновый поток. */
const renderer = { render: (result: ReportResult, options: PdfRenderOptions) => renderReportPdf(result, options, TZ) };

const pool = new WorkerPool({
  entry: BACKGROUND_WORKER_ENTRY,
  threads: 1,
  maxQueued: 8,
  idleMs: 60_000,
  memoryCeilingBytes: Number.MAX_SAFE_INTEGER,
  memorySampleMs: 100,
});
afterAll(() => pool.onModuleDestroy());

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

describe('ReportPdfRenderer — в пуле фоновых потоков (ADR-0050)', () => {
  const pooled = new ReportPdfRenderer(TZ, pool);

  it('PDF из потока — тот же документ, что без потока', async () => {
    const options = { operatorName: 'Иванов И. И.', documentNumber: 'ABCD-EFGH-JKMN', qrText: 'reflex:doc:ABCDEFGHJKMN#key' };
    const viaPool = await pooled.render(report(300), options, { priority: 'interactive' });
    const direct = await renderReportPdf(report(300), options, TZ);
    expect(viaPool.pageCount).toBe(direct.pageCount);
    expect(Buffer.from(viaPool.bytes).equals(Buffer.from(direct.bytes))).toBe(true);
    expect((await PDFDocument.load(viaPool.bytes)).getPageCount()).toBe(viaPool.pageCount);
  });

  it('отмена — reports.exportCanceled', async () => {
    const error = await expectRejects(() =>
      pooled.render(report(5), { operatorName: 'Иванов И. И.' }, { priority: 'interactive', signal: AbortSignal.abort() }),
    );
    expect(error).toBeInstanceOf(AppException);
    expect((error as AppException).code).toBe('reports.exportCanceled');
  });
});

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

  describe('раздел chart (шаг 156)', () => {
    /** Отчёт: график из `values` и под ним таблица из `rowCount` строк. */
    function withChart(values: readonly number[], rowCount: number): ReportResult {
      const base = report(rowCount);
      const chart: ReportChartSection = {
        kind: 'chart',
        id: 'chart',
        title: REPORT_MESSAGES.departmentAttendance.chartTitle,
        unit: '%',
        target: 90,
        bars: values.map((value, index) => ({
          label: `${String(index + 1).padStart(2, '0')}.10`,
          value,
          ...(value < 70 ? { tone: 'danger' as const } : value < 90 ? { tone: 'warning' as const } : {}),
        })),
      };
      return { ...base, sections: [chart, ...base.sections] };
    }

    it('chart рисуется: страниц не меньше, чем без него', async () => {
      const without = await renderer.render(report(60), { operatorName: 'Иванов И. И.' });
      const withIt = await renderer.render(withChart([92, 71, 100], 60), { operatorName: 'Иванов И. И.' });
      expect(withIt.pageCount).toBeGreaterThanOrEqual(without.pageCount);
      expect(withIt.bytes.byteLength).toBeGreaterThan(without.bytes.byteLength);
      expect((await PDFDocument.load(withIt.bytes)).getPageCount()).toBe(withIt.pageCount);
    });

    it('не падает на 31 столбце, на 1 столбце и на всех нулях', async () => {
      const month = Array.from({ length: 31 }, (_, index) => 40 + index * 2);
      for (const values of [month, [85], Array.from({ length: 31 }, () => 0)]) {
        const { bytes, pageCount } = await renderer.render(withChart(values, 0), { operatorName: 'Иванов И. И.' });
        expect(pageCount).toBe(1);
        expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
      }
    });

    it('раскладка: 31 столбец на книжном листе — подписи через одну и реже, столбцы в поле графика', () => {
      const measure = (text: string, size: number) => text.length * size * 0.55;
      const chart = withChart(Array.from({ length: 31 }, () => 50), 0).sections[0] as ReportChartSection;
      const item = layoutChart(chart, 100, pageGeometry('portrait'), measure);
      expect(item.bars).toHaveLength(31);
      expect(item.labels.length).toBeLessThan(31);
      expect(item.labels[0]!.text).toBe('01.10');
      for (const bar of item.bars) {
        expect(bar.x).toBeGreaterThanOrEqual(item.plot.x);
        expect(bar.x + bar.width).toBeLessThanOrEqual(item.plot.x + item.plot.width + 0.001);
        expect(bar.y + bar.height).toBeCloseTo(item.plot.y + item.plot.height);
      }
      // Ось — 0…100, линия нормы на 90 %: выше середины поля.
      expect(item.ticks.map((tick) => tick.text)).toEqual(['0', '25', '50', '75', '100']);
      expect(item.target!.y).toBeLessThan(item.plot.y + item.plot.height / 2);
    });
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
