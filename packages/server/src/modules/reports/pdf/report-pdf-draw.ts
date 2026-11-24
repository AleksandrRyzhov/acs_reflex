import { REPORT_MESSAGES, formatZonedDateTime, type ReportResult, type ReportTone } from '@reflex/shared';
import {
  PDFDocument,
  beginText,
  endText,
  fill,
  fillAndStroke,
  lineTo,
  moveTo,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  rgb,
  setFillingColor,
  setFontAndSize,
  setDashPattern,
  setLineWidth,
  setStrokingColor,
  setTextMatrix,
  showText,
  stroke,
  type Color,
  type PDFContext,
  type PDFFont,
  type PDFName,
  type PDFOperator,
  type PDFPage,
} from 'pdf-lib';
import { pdfFontBytes, plainFontkit } from './pdf-fonts';
import { createQrMatrix } from './qr';
import { PdfText } from './pdf-text';
import {
  CELL_PADDING_Y,
  FOOTER_SIZE,
  LINE_HEIGHT,
  PAGE_MARGIN,
  layoutReport,
  type ChartItem,
  type KpiItem,
  type NoteItem,
  type PageGeometry,
  type PageItem,
  type QrSlotItem,
  type RowItem,
  type TextItem,
} from './pdf-layout';

/** Матрица QR-кода — строит `pdf/qr.ts` (шаг 143). */
export interface QrMatrix {
  readonly size: number;
  isDark(row: number, col: number): boolean;
}

export interface PdfRenderOptions {
  /** Имя оператора в подвале — снимок на момент выгрузки. */
  readonly operatorName: string;
  /** Номер документа в подвале каждой страницы (шаг 143); без него место пустое. */
  readonly documentNumber?: string;
  /**
   * Текст QR-кода в месте 72×72 справа вверху первой страницы (шаг 143). Матрицу
   * строит поток, который рисует PDF: в поток уходят только данные (ADR-0050, п. 8).
   */
  readonly qrText?: string;
}

export interface RenderedPdf {
  readonly bytes: Uint8Array;
  readonly pageCount: number;
}

const TEXT = rgb(0.1, 0.1, 0.12);
const MUTED = rgb(0.42, 0.42, 0.45);
const RULE = rgb(0.8, 0.8, 0.82);
const HEADER_FILL = rgb(0.88, 0.88, 0.9);
const GROUP_FILL = rgb(0.93, 0.93, 0.94);
const KPI_FILL = rgb(0.97, 0.97, 0.98);
/** Подпись под QR-кодом: кегль и высота строки, отнятой у квадрата кода. */
const QR_CAPTION_SIZE = 6;
const QR_CAPTION_HEIGHT = 9;
const NOTE_FILL ={ info: rgb(0.93, 0.95, 0.98), warning: rgb(1, 0.95, 0.72) } as const;

/**
 * Тона ячеек: светлая заливка + цвет текста. Яркость заливок разная
 * (≈ 0,94 / 0,87 / 0,81), чтобы при чёрно-белой печати тона различались
 * плотностью серого; смысл всё равно несёт сам текст ячейки.
 */
const TONES: Record<Exclude<ReportTone, 'default'>, { fill?: Color; text: Color }> = {
  success: { fill: rgb(0.88, 0.96, 0.88), text: rgb(0.08, 0.4, 0.16) },
  warning: { fill: rgb(0.99, 0.86, 0.66), text: rgb(0.55, 0.28, 0) },
  danger: { fill: rgb(0.97, 0.76, 0.76), text: rgb(0.6, 0.08, 0.08) },
  muted: { text: MUTED },
};

/**
 * Столбцы графика (шаг 156): обычный — акцентом, тона — насыщенной заливкой
 * (заливки ячеек слишком светлые для столбца); `muted` — серый.
 */
const BAR_FILLS: Record<ReportTone, Color> = {
  default: rgb(0.24, 0.36, 0.86),
  success: rgb(0.2, 0.6, 0.3),
  warning: rgb(0.93, 0.6, 0.2),
  danger: rgb(0.78, 0.18, 0.18),
  muted: rgb(0.75, 0.75, 0.78),
};

/** Тона ячеек шапки: фон темнее серой шапки (`HEADER_FILL`), текст — как у шапки. */
const HEADER_TONES: Record<Exclude<ReportTone, 'default'>, { fill: Color; text: Color }> = {
  success: { fill: rgb(0.8, 0.9, 0.8), text: TEXT },
  warning: { fill: rgb(0.96, 0.82, 0.6), text: TEXT },
  danger: { fill: rgb(0.93, 0.72, 0.72), text: TEXT },
  muted: { fill: rgb(0.72, 0.72, 0.75), text: TEXT },
};

/**
 * `ReportResult` → PDF A4 (шаг 142, ADR-0030): раскладка (`pdf-layout.ts`) до
 * рисования, поэтому «Стр. N из M» известно на каждой странице. Шрифты встраиваются
 * подмножеством в **каждый** документ; байты TTF и разобранный шрифт — из кэша
 * `pdf-fonts.ts`, текст — без shaping OpenType (`plainFontkit`); знаки, которых нет
 * в Noto Sans, — запасным шрифтом (`PdfText`). Без Nest: выполняется в фоновом
 * потоке (`report-pdf.task.ts`). Файл не сохраняется на диск.
 */
export async function renderReportPdf(result: ReportResult, options: PdfRenderOptions, timeZone: string): Promise<RenderedPdf> {
  const generatedAt = new Date(result.generatedAt);
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.registerFontkit(plainFontkit);
  const bytes = pdfFontBytes();
  const text = new PdfText(
    {
      regular: await doc.embedFont(bytes.regular, { subset: true }),
      bold: await doc.embedFont(bytes.bold, { subset: true }),
      symbols: await doc.embedFont(bytes.symbols, { subset: true }),
    },
    bytes,
  );

  doc.setTitle(result.title, { showInWindowTitleBar: true });
  doc.setAuthor(REPORT_MESSAGES.pdf.author);
  doc.setCreator(REPORT_MESSAGES.pdf.author);
  doc.setProducer(REPORT_MESSAGES.pdf.producer);
  doc.setLanguage('ru-RU');
  doc.setCreationDate(generatedAt);
  doc.setModificationDate(generatedAt);

  const layout = layoutReport(result, (value, size, bold) => text.width(value, size, bold));
  // «13.10.2026 14:05» — без секунд.
  const footerLeft = REPORT_MESSAGES.pdf.footer(formatZonedDateTime(generatedAt, timeZone).slice(0, 16), options.operatorName);
  const pageCount = layout.pages.length;
  const qr = options.qrText === undefined ? undefined : createQrMatrix(options.qrText);

  layout.pages.forEach((laidOut, index) => {
    const page = doc.addPage([layout.geometry.width, layout.geometry.height]);
    const draw = new PageDrawer(doc.context, page, layout.geometry, text, qr);
    for (const item of laidOut.items) draw.item(item);
    draw.footer(footerLeft, REPORT_MESSAGES.pdf.page(index + 1, pageCount), options.documentNumber);
    draw.finish();
  });

  // Без потоков объектов: словари (и `/FontFile2`) читаются старыми просмотрщиками.
  return { bytes: await doc.save({ useObjectStreams: false }), pageCount };
}

/**
 * Рисование одной страницы; `y` раскладки — от верха, PDF — от низа.
 *
 * Команды собираются в два списка и уходят в страницу одним сжатым потоком:
 * сначала графика (заливки и линии), поверх — весь текст одним блоком `BT…ET`.
 * Цвет, шрифт и толщина линии задаются только при смене. `page.drawText`
 * на каждую строку даёт ~10 команд-объектов (свой `q…Q`, `BT…ET`, шрифт, цвет),
 * и pdf-lib держит их до `save`: на 300 страниц — сотни мегабайт (замер шага 142).
 * Здесь на строку текста — две команды (`Tm`, `Tj`).
 */
class PageDrawer {
  private readonly graphics: PDFOperator[] = [];
  private readonly texts: PDFOperator[] = [];
  /** Шрифты в ресурсах страницы — только использованные на ней. */
  private readonly fontKeys = new Map<PDFFont, PDFName>();
  private fillColor: Color | undefined;
  private strokeColor: Color | undefined;
  private lineWidth: number | undefined;
  private textColor: Color | undefined;
  private textFont: PDFFont | undefined;
  private textSize: number | undefined;

  constructor(
    private readonly context: PDFContext,
    private readonly page: PDFPage,
    private readonly geometry: PageGeometry,
    private readonly pdfText: PdfText,
    private readonly qrMatrix: QrMatrix | undefined,
  ) {}

  item(item: PageItem): void {
    switch (item.kind) {
      case 'text':
        return this.text(item);
      case 'kpi':
        return this.kpi(item);
      case 'note':
        return this.note(item);
      case 'row':
        return this.row(item);
      case 'chart':
        return this.chart(item);
      case 'qrSlot':
        return this.qr(item);
    }
  }

  footer(left: string, right: string, documentNumber: string | undefined): void {
    const lineHeight = FOOTER_SIZE * LINE_HEIGHT;
    const top = this.geometry.height - PAGE_MARGIN - 2 * lineHeight;
    const width = this.geometry.width - 2 * PAGE_MARGIN;
    this.hline(PAGE_MARGIN, PAGE_MARGIN + width, top - 3, 0.5, RULE);
    if (documentNumber !== undefined) {
      this.line(REPORT_MESSAGES.pdf.documentNumber(documentNumber), PAGE_MARGIN, top, FOOTER_SIZE, true, TEXT);
    }
    this.line(left, PAGE_MARGIN, top + lineHeight, FOOTER_SIZE, false, MUTED);
    const rightWidth = this.pdfText.width(right, FOOTER_SIZE, false);
    this.line(right, PAGE_MARGIN + width - rightWidth, top + lineHeight, FOOTER_SIZE, false, MUTED);
  }

  /**
   * Отдаёт команды странице: графика, поверх неё — текст. Поток страницы
   * сразу сериализуется и сжимается (`flateStream`), а не копится объектами
   * до `save`, как у `page.pushOperators`: память не растёт с числом страниц.
   */
  finish(): void {
    const operators = [pushGraphicsState(), ...this.graphics, beginText(), ...this.texts, endText(), popGraphicsState()];
    const content = this.context.flateStream(operators.map((operator) => operator.toString()).join('\n'));
    this.page.node.addContentStream(this.context.register(content));
  }

  /**
   * QR-код в месте 72×72 (шаг 143): квадрат кода сверху, под ним подпись
   * «Проверка подлинности». Тёмные модули строки рисуются отрезками подряд —
   * один прямоугольник на отрезок, а не на модуль. Белое поле вокруг кода
   * (quiet zone) даёт сама страница: слева отступ от текста, сверху — поле листа.
   */
  private qr(item: QrSlotItem): void {
    if (!this.qrMatrix) return;
    const { size: modules, isDark } = this.qrMatrix;
    const side = item.size - QR_CAPTION_HEIGHT;
    const cell = side / modules;
    const left = item.x + (item.size - side) / 2;
    for (let row = 0; row < modules; row++) {
      let col = 0;
      while (col < modules) {
        if (!isDark(row, col)) {
          col++;
          continue;
        }
        const start = col;
        while (col < modules && isDark(row, col)) col++;
        this.rect(left + start * cell, item.y + row * cell, (col - start) * cell, cell, TEXT);
      }
    }
    const caption = REPORT_MESSAGES.pdf.qrCaption;
    const captionWidth = this.pdfText.width(caption, QR_CAPTION_SIZE, false);
    this.line(caption, item.x + (item.size - captionWidth) / 2, item.y + side + 1, QR_CAPTION_SIZE, false, MUTED);
  }

  /**
   * График (шаг 156): серые деления с подписями, столбцы — заливкой по тону,
   * подписи оси X, линия нормы пунктиром с подписью справа.
   */
  private chart(item: ChartItem): void {
    const { plot, size } = item;
    this.line(item.unitLabel.text, item.unitLabel.x, item.unitLabel.y, size, false, MUTED);
    for (const tick of item.ticks) {
      this.hline(plot.x, plot.x + plot.width, tick.y, 0.4, RULE);
      const width = this.pdfText.width(tick.text, size, false);
      this.line(tick.text, item.labelRight - width, tick.y - (size * LINE_HEIGHT) / 2, size, false, MUTED);
    }
    for (const bar of item.bars) {
      if (bar.height <= 0) continue;
      this.rect(bar.x, bar.y, bar.width, bar.height, BAR_FILLS[bar.tone ?? 'default']);
    }
    for (const label of item.labels) this.line(label.text, label.x, label.y, size, false, MUTED);
    if (item.target) {
      this.graphics.push(setDashPattern([3, 2], 0));
      this.hline(plot.x, plot.x + plot.width, item.target.y, 0.8, TEXT);
      // Образец пунктира перед подписью легенды.
      const legendY = item.target.textY + (size * LINE_HEIGHT) / 2;
      this.hline(item.target.textX - 18, item.target.textX - 4, legendY, 0.8, TEXT);
      this.graphics.push(setDashPattern([], 0));
      this.line(item.target.text, item.target.textX, item.target.textY, size, false, TEXT);
    }
  }

  private text(item: TextItem): void {
    this.line(item.text, item.x, item.y, item.size, item.bold, item.muted ? MUTED : TEXT);
  }

  private kpi(item: KpiItem): void {
    this.rect(item.x, item.y, item.width, item.height, KPI_FILL, RULE);
    const tone = item.kpi.tone && item.kpi.tone !== 'default' ? TONES[item.kpi.tone].text : TEXT;
    this.line(item.kpi.label, item.x + 6, item.y + 4, 8, false, MUTED);
    this.line(item.kpi.value, item.x + 6, item.y + 15, 14, true, tone);
  }

  private note(item: NoteItem): void {
    this.rect(item.x, item.y, item.width, item.height, NOTE_FILL[item.tone]);
    item.lines.forEach((text, index) => {
      this.line(text, item.x + 6, item.y + 6 + index * item.size * LINE_HEIGHT, item.size, false, TEXT);
    });
  }

  private row(item: RowItem): void {
    const left = item.columns[0]!.x;
    const right = item.columns[item.columns.length - 1]!.x + item.columns[item.columns.length - 1]!.width;
    if (item.rowKind === 'header') this.rect(left, item.y, right - left, item.height, HEADER_FILL);
    if (item.rowKind === 'group') this.rect(left, item.y, right - left, item.height, GROUP_FILL);

    const bold = item.rowKind !== 'data';
    item.cells.forEach((cell, index) => {
      const column = item.columns[index]!;
      const size = cell.size ?? item.size;
      // Тон заголовка (выходной в сетке табеля, шаг 154) — только фон ячейки, текст как у шапки.
      const tone =
        cell.tone && cell.tone !== 'default' ? (item.rowKind === 'header' ? HEADER_TONES[cell.tone] : TONES[cell.tone]) : undefined;
      if (tone?.fill) this.rect(column.x, item.y, column.width, item.height, tone.fill);
      cell.lines.forEach((text, lineIndex) => {
        const x =
          cell.align === 'right'
            ? column.x + column.width - item.paddingX - this.pdfText.width(text, size, bold)
            : cell.align === 'center'
              ? column.x + (column.width - this.pdfText.width(text, size, bold)) / 2
              : column.x + item.paddingX;
        // Ужатый текст — по середине строки обычного кегля.
        const y = item.y + CELL_PADDING_Y + lineIndex * item.size * LINE_HEIGHT + ((item.size - size) * LINE_HEIGHT) / 2;
        this.line(text, x, y, size, bold, tone?.text ?? TEXT);
      });
    });

    // Итог — с линией сверху; остальные строки разделены тонкой линией снизу.
    if (item.rowKind === 'total') this.hline(left, right, item.y, 1, TEXT);
    this.hline(left, right, item.y + item.height, item.rowKind === 'header' ? 0.8 : 0.4, RULE);
  }

  /** Строка текста; `top` — верх строки высотой `size × LINE_HEIGHT`. */
  private line(text: string, x: number, top: number, size: number, bold: boolean, color: Color): void {
    if (text === '') return;
    if (this.textColor !== color) {
      this.texts.push(setFillingColor(color));
      this.textColor = color;
    }
    const baseline = round(this.geometry.height - (top + ((LINE_HEIGHT - 1) * size) / 2 + 0.85 * size));
    let runX = x;
    for (const run of this.pdfText.runs(text, bold)) {
      if (this.textFont !== run.font || this.textSize !== size) {
        this.texts.push(setFontAndSize(this.fontKey(run.font), size));
        this.textFont = run.font;
        this.textSize = size;
      }
      this.texts.push(setTextMatrix(1, 0, 0, 1, round(runX), baseline), showText(run.font.encodeText(run.text)));
      runX += run.font.widthOfTextAtSize(run.text, size);
    }
  }

  private fontKey(font: PDFFont): PDFName {
    let key = this.fontKeys.get(font);
    if (!key) {
      key = this.page.node.newFontDictionary(font.name, font.ref);
      this.fontKeys.set(font, key);
    }
    return key;
  }

  private rect(x: number, top: number, width: number, height: number, fillColor: Color, border?: Color): void {
    if (this.fillColor !== fillColor) {
      this.graphics.push(setFillingColor(fillColor));
      this.fillColor = fillColor;
    }
    this.graphics.push(rectangle(round(x), round(this.geometry.height - top - height), round(width), round(height)));
    if (border) {
      this.strokeStyle(0.5, border);
      this.graphics.push(fillAndStroke());
    } else {
      this.graphics.push(fill());
    }
  }

  private hline(left: number, right: number, top: number, thickness: number, color: Color): void {
    const y = round(this.geometry.height - top);
    this.strokeStyle(thickness, color);
    this.graphics.push(moveTo(round(left), y), lineTo(round(right), y), stroke());
  }

  private strokeStyle(width: number, color: Color): void {
    if (this.lineWidth !== width) {
      this.graphics.push(setLineWidth(width));
      this.lineWidth = width;
    }
    if (this.strokeColor !== color) {
      this.graphics.push(setStrokingColor(color));
      this.strokeColor = color;
    }
  }
}

/** Координаты — до сотых пункта: короче поток команд, глазу не видно. */
function round(value: number): number {
  return Math.round(value * 100) / 100;
}
