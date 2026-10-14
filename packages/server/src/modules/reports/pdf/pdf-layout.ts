import {
  REPORT_COMPACT_COLUMNS,
  REPORT_MESSAGES,
  chartLabelEvery,
  chartScale,
  isReportSectionEmpty,
  type ReportChartSection,
  type ReportColumn,
  type ReportKpi,
  type ReportNote,
  type ReportResult,
  type ReportRow,
  type ReportTableSection,
  type ReportTone,
} from '@reflex/shared';

/**
 * Раскладка PDF отчёта (шаг 142, ADR-0030) — чистые функции без pdf-lib:
 * ширины колонок, перенос текста, разбиение на страницы. Рендерер только рисует
 * готовые страницы. Число страниц известно после раскладки — поэтому два прохода:
 * разложить → нарисовать («Стр. N из M» на каждой).
 *
 * Координаты — от верхнего левого угла страницы, в пунктах; `y` — верх элемента.
 */

/** Ширина текста в пунктах: в рендерере — `font.widthOfTextAtSize`, в тестах — «длина × 5». */
export type MeasureText = (text: string, size: number, bold: boolean) => number;

export const A4_PORTRAIT = { width: 595, height: 842 } as const;
export const PAGE_MARGIN = 36;
export const TITLE_SIZE = 16;
export const SUBTITLE_SIZE = 10;
export const TABLE_FONT_SIZE = 9;
/**
 * Компактный раздел (> `REPORT_COMPACT_COLUMNS` колонок, сетка табеля — шаг 154): мельче шрифт, уже
 * поле ячейки и минимум колонки — 31 день месяца и итоги влезают в альбомный лист.
 */
export const TABLE_FONT_SIZE_DENSE = 7;
export const MIN_COLUMN_WIDTH = 28;
export const MIN_COLUMN_WIDTH_DENSE = 14;
/** Текст в одно слово («12:20») в узкой колонке компактного раздела ужимается, но не мельче этого. */
export const MIN_FIT_FONT_SIZE = 5;
/** Ячейка — не больше трёх строк, дальше «…». */
export const MAX_CELL_LINES = 3;
const ELLIPSIS = '…';
/**
 * Пробел, по которому можно перенести строку: любой, кроме неразрывного —
 * «92 %» и «10 000» (шаг 156) не расходятся по строкам, а ужимаются как одно слово.
 */
const BREAKING_SPACE = /[^\S ]+/;

export const LINE_HEIGHT = 1.25;
export const CELL_PADDING_X = 3;
export const CELL_PADDING_X_DENSE = 1.5;
export const CELL_PADDING_Y = 3;
/** Место под QR-код справа вверху первой страницы (рисует шаг 143). */
export const QR_SLOT_SIZE = 72;
const QR_GAP = 12;
const KPI_WIDTH = 120;
const KPI_HEIGHT = 36;
const KPI_GAP = 8;
const NOTE_SIZE = 9;
const NOTE_PADDING = 6;
const BLOCK_GAP = 10;
const SECTION_TITLE_SIZE = 11;
/** График (шаг 156): блок целиком — поле, деления и подписи. */
export const CHART_HEIGHT = 160;
const CHART_FONT_SIZE = 7;
/** Слева — подписи делений оси Y. */
const CHART_AXIS_WIDTH = 26;
/** Сверху — подпись единиц и линии нормы, снизу — подписи оси X. */
const CHART_TOP_GAP = 12;
const CHART_BOTTOM_GAP = 12;
/** Столбец — доля места на него, но не шире этого. */
const CHART_BAR_SHARE = 0.7;
const CHART_BAR_MAX_WIDTH = 40;
const CHART_LABEL_GAP = 4;
/** Подвал: строка номера документа и строка «сформирован … / Стр. N из M». */
export const FOOTER_SIZE = 8;
export const FOOTER_HEIGHT = 2 * FOOTER_SIZE * LINE_HEIGHT + 6;

export interface PageGeometry {
  readonly width: number;
  readonly height: number;
  /** Ширина между полями. */
  readonly contentWidth: number;
  /** Нижняя граница тела страницы: ниже — подвал. */
  readonly bodyBottom: number;
}

export function pageGeometry(orientation: ReportResult['orientation']): PageGeometry {
  const { width, height } =
    orientation === 'landscape' ? { width: A4_PORTRAIT.height, height: A4_PORTRAIT.width } : A4_PORTRAIT;
  return { width, height, contentWidth: width - 2 * PAGE_MARGIN, bodyBottom: height - PAGE_MARGIN - FOOTER_HEIGHT };
}

/** Раздел шире `REPORT_COMPACT_COLUMNS` колонок — компактный (то же правило на экране). */
export function isCompactTable(columnCount: number): boolean {
  return columnCount > REPORT_COMPACT_COLUMNS;
}

export function tableFontSize(columnCount: number): number {
  return isCompactTable(columnCount) ? TABLE_FONT_SIZE_DENSE : TABLE_FONT_SIZE;
}

/**
 * Ширины колонок — пропорционально `weight` на `total`, не меньше `min`.
 * Узкая колонка поднимается до минимума, остаток делят остальные по весам.
 * Если минимумов не хватает на ширину — все по минимуму (таблица шире страницы:
 * колонок больше, чем `total / min`, в каталоге отчётов таких нет).
 */
export function columnWidths(weights: readonly number[], total: number, min = MIN_COLUMN_WIDTH): number[] {
  const widths: (number | null)[] = weights.map(() => null);
  for (;;) {
    const free = weights.flatMap((weight, index) => (widths[index] === null ? [weight] : []));
    const fixed = widths.reduce<number>((sum, width) => sum + (width ?? 0), 0);
    const weightSum = free.reduce((sum, weight) => sum + weight, 0);
    const remaining = total - fixed;
    let changed = false;
    weights.forEach((weight, index) => {
      if (widths[index] !== null) return;
      const share = weightSum > 0 ? (remaining * weight) / weightSum : remaining / free.length;
      if (share < min) {
        widths[index] = min;
        changed = true;
      }
    });
    if (!changed) {
      return weights.map((weight, index) => {
        const width = widths[index];
        if (width !== null && width !== undefined) return width;
        return weightSum > 0 ? (remaining * weight) / weightSum : remaining / free.length;
      });
    }
  }
}

/**
 * Перенос по словам в ширину `maxWidth`. Слово длиннее строки режется по
 * символам; строк не больше `maxLines` — последняя кончается «…».
 * Пустой текст — одна пустая строка (высота строки таблицы не схлопывается).
 */
export function wrapText(
  text: string,
  maxWidth: number,
  size: number,
  bold: boolean,
  measure: MeasureText,
  maxLines = MAX_CELL_LINES,
): string[] {
  const fits = (value: string) => measure(value, size, bold) <= maxWidth;
  const lines: string[] = [];
  let current = '';

  const pushWord = (word: string) => {
    const candidate = current === '' ? word : `${current} ${word}`;
    if (fits(candidate)) {
      current = candidate;
      return;
    }
    if (current !== '') lines.push(current);
    current = '';
    // Слово не влезает и в пустую строку — режем по символам.
    let rest = word;
    while (!fits(rest)) {
      let cut = 1;
      while (cut < rest.length && fits(rest.slice(0, cut + 1))) cut++;
      lines.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    current = rest;
  };

  for (const paragraph of text.split(/\r?\n/)) {
    for (const word of paragraph.split(BREAKING_SPACE).filter((part) => part !== '')) pushWord(word);
    lines.push(current);
    current = '';
  }

  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  let last = kept[maxLines - 1]!;
  while (last.length > 0 && !fits(`${last}${ELLIPSIS}`)) last = last.slice(0, -1);
  kept[maxLines - 1] = `${last.trimEnd()}${ELLIPSIS}`;
  return kept;
}

/** Выравнивание колонки: числа и длительности — вправо, остальное — как задано или влево. */
export function columnAlign(column: ReportColumn): 'left' | 'right' | 'center' {
  if (column.align) return column.align;
  return column.kind === 'number' || column.kind === 'duration' ? 'right' : 'left';
}

// --- Элементы страницы ---

export interface TextItem {
  readonly kind: 'text';
  readonly x: number;
  readonly y: number;
  readonly text: string;
  readonly size: number;
  readonly bold: boolean;
  readonly muted?: boolean;
}

export interface KpiItem {
  readonly kind: 'kpi';
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly kpi: ReportKpi;
}

export interface NoteItem {
  readonly kind: 'note';
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly tone: ReportNote['tone'];
  readonly lines: readonly string[];
  readonly size: number;
}

/** Пустое место под QR-код (шаг 143). */
export interface QrSlotItem {
  readonly kind: 'qrSlot';
  readonly x: number;
  readonly y: number;
  readonly size: number;
}

export interface LaidOutCell {
  readonly lines: readonly string[];
  readonly align: 'left' | 'right' | 'center';
  readonly tone?: ReportTone;
  /** Кегль ячейки, если текст ужат под узкую колонку; иначе — кегль строки. */
  readonly size?: number;
}

/**
 * Строка таблицы. `header` — заголовок колонок (повторяется на каждой странице),
 * `group` — одна ячейка во всю ширину.
 */
export interface RowItem {
  readonly kind: 'row';
  readonly rowKind: 'header' | ReportRow['kind'];
  readonly y: number;
  readonly height: number;
  readonly size: number;
  /** Поле ячейки слева и справа: у компактного раздела уже. */
  readonly paddingX: number;
  /** Левые края и ширины колонок; у `group` — одна колонка во всю ширину. */
  readonly columns: readonly { readonly x: number; readonly width: number }[];
  readonly cells: readonly LaidOutCell[];
  /** Индекс строки в разделе (`data`/`group`/`total`); у заголовка — нет. */
  readonly rowIndex?: number;
}

/**
 * График раздела (шаг 156) — уже разложенный: столбцы, деления оси Y, подписи
 * оси X (каждая N-я, `chartLabelEvery`) и линия нормы. Рендерер только рисует.
 */
export interface ChartItem {
  readonly kind: 'chart';
  /** Поле графика — прямоугольник, где стоят столбцы. */
  readonly plot: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly size: number;
  /** Подпись единиц над осью Y: «%», «чел.». */
  readonly unitLabel: { readonly x: number; readonly y: number; readonly text: string };
  /** Деления оси Y: линия на высоте `y`, подпись справа налево до `labelRight`. */
  readonly ticks: readonly { readonly y: number; readonly text: string }[];
  readonly labelRight: number;
  readonly bars: readonly {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
    readonly tone?: ReportTone;
  }[];
  /** Подписи оси X — по центру столбца. */
  readonly labels: readonly { readonly x: number; readonly y: number; readonly text: string }[];
  readonly target?: { readonly y: number; readonly text: string; readonly textX: number; readonly textY: number };
}

export type PageItem = TextItem | KpiItem | NoteItem | QrSlotItem | RowItem | ChartItem;

export interface LaidOutPage {
  readonly items: readonly PageItem[];
}

export interface ReportLayout {
  readonly geometry: PageGeometry;
  readonly pages: readonly LaidOutPage[];
}

/** Таблица раздела с готовыми ширинами и перенесёнными строками. */
interface PreparedTable {
  readonly title: string;
  readonly hasOwnTitle: boolean;
  readonly size: number;
  readonly columns: readonly { readonly x: number; readonly width: number }[];
  readonly header: Omit<RowItem, 'y'>;
  readonly rows: readonly Omit<RowItem, 'y'>[];
}

function lineHeight(size: number): number {
  return size * LINE_HEIGHT;
}

function rowHeight(lineCount: number, size: number): number {
  return Math.max(1, lineCount) * lineHeight(size) + 2 * CELL_PADDING_Y;
}

function prepareTable(
  section: ReportTableSection,
  reportTitle: string,
  geometry: PageGeometry,
  measure: MeasureText,
): PreparedTable {
  const compact = isCompactTable(section.columns.length);
  const size = tableFontSize(section.columns.length);
  const paddingX = compact ? CELL_PADDING_X_DENSE : CELL_PADDING_X;
  const widths = columnWidths(
    section.columns.map((column) => column.weight),
    geometry.contentWidth,
    compact ? MIN_COLUMN_WIDTH_DENSE : MIN_COLUMN_WIDTH,
  );
  const columns = widths.reduce<{ x: number; width: number }[]>((acc, width) => {
    const x = acc.length === 0 ? PAGE_MARGIN : acc[acc.length - 1]!.x + acc[acc.length - 1]!.width;
    acc.push({ x, width });
    return acc;
  }, []);
  const textWidth = (width: number) => Math.max(1, width - 2 * paddingX);

  /**
   * Текст ячейки: по словам в ширину колонки. В компактном разделе одно
   * слово, которое не влезает («12:20», «Прогул»), ужимается кеглем, а не
   * режется по буквам — пока не мельче `MIN_FIT_FONT_SIZE`.
   */
  const layoutCell = (text: string, width: number, bold: boolean): Pick<LaidOutCell, 'lines' | 'size'> => {
    const available = textWidth(width);
    if (compact && text !== '' && !BREAKING_SPACE.test(text)) {
      const natural = measure(text, size, bold);
      if (natural > available) {
        const fitted = Math.floor(((size * available) / natural) * 10) / 10;
        if (fitted >= MIN_FIT_FONT_SIZE) return { lines: [text], size: fitted };
      }
    }
    return { lines: wrapText(text, available, size, bold, measure) };
  };

  const headerCells = section.columns.map(
    (column, index): LaidOutCell => ({
      ...layoutCell(column.title, columns[index]!.width, true),
      align: columnAlign(column),
      ...(column.headerTone && column.headerTone !== 'default' && { tone: column.headerTone }),
    }),
  );
  const header: Omit<RowItem, 'y'> = {
    kind: 'row',
    rowKind: 'header',
    size,
    paddingX,
    columns,
    cells: headerCells,
    height: rowHeight(Math.max(...headerCells.map((cell) => cell.lines.length)), size),
  };

  const fullWidth = [{ x: PAGE_MARGIN, width: geometry.contentWidth }];
  const rows = section.rows.map((row, rowIndex): Omit<RowItem, 'y'> => {
    if (row.kind === 'group') {
      const lines = wrapText(row.title ?? '', textWidth(geometry.contentWidth), size, true, measure);
      return {
        kind: 'row',
        rowKind: 'group',
        size,
        paddingX,
        columns: fullWidth,
        cells: [{ lines, align: 'left' }],
        height: rowHeight(lines.length, size),
        rowIndex,
      };
    }
    const bold = row.kind === 'total';
    const cells = section.columns.map((column, index): LaidOutCell => {
      const cell = row.cells[column.key];
      return {
        ...layoutCell(cell?.text ?? '', columns[index]!.width, bold),
        align: columnAlign(column),
        ...(cell?.tone && cell.tone !== 'default' && { tone: cell.tone }),
      };
    });
    return {
      kind: 'row',
      rowKind: row.kind,
      size,
      paddingX,
      columns,
      cells,
      height: rowHeight(Math.max(...cells.map((cell) => cell.lines.length)), size),
      rowIndex,
    };
  });

  return {
    title: section.title ?? reportTitle,
    hasOwnTitle: section.title !== undefined,
    size,
    columns,
    header,
    rows,
  };
}

/**
 * График `CHART_HEIGHT` в ширину страницы, верх — `top` (шаг 156). Деления оси Y —
 * `chartScale`, подписи оси X — каждая N-я (`chartLabelEvery`): те же правила, что
 * у графика на экране.
 */
export function layoutChart(section: ReportChartSection, top: number, geometry: PageGeometry, measure: MeasureText): ChartItem {
  const size = CHART_FONT_SIZE;
  const plot = {
    x: PAGE_MARGIN + CHART_AXIS_WIDTH,
    y: top + CHART_TOP_GAP,
    width: geometry.contentWidth - CHART_AXIS_WIDTH,
    height: CHART_HEIGHT - CHART_TOP_GAP - CHART_BOTTOM_GAP,
  };
  const scale = chartScale(section);
  const yOf = (value: number) => plot.y + plot.height - (Math.min(Math.max(value, 0), scale.max) / scale.max) * plot.height;

  const slot = plot.width / Math.max(1, section.bars.length);
  const barWidth = Math.min(slot * CHART_BAR_SHARE, CHART_BAR_MAX_WIDTH);
  const labelWidth = Math.max(0, ...section.bars.map((bar) => measure(bar.label, size, false))) + CHART_LABEL_GAP;
  const every = chartLabelEvery(section.bars.length, slot, labelWidth);
  const labelY = plot.y + plot.height + 2;

  const bars = section.bars.map((bar, index) => {
    const y = yOf(bar.value);
    return {
      x: plot.x + slot * index + (slot - barWidth) / 2,
      y,
      width: barWidth,
      height: plot.y + plot.height - y,
      ...(bar.tone && bar.tone !== 'default' && { tone: bar.tone }),
    };
  });
  const labels = section.bars.flatMap((bar, index) =>
    index % every === 0
      ? [{ x: plot.x + slot * index + slot / 2 - measure(bar.label, size, false) / 2, y: labelY, text: bar.label }]
      : [],
  );

  let target: ChartItem['target'];
  if (section.target !== undefined) {
    const y = yOf(section.target);
    const text = REPORT_MESSAGES.chart.target(section.target, section.unit);
    // Подпись — легендой в верхнем поле справа: над линией она наезжала бы на столбцы.
    target = { y, text, textX: plot.x + plot.width - measure(text, size, false), textY: top };
  }

  return {
    kind: 'chart',
    plot,
    size,
    unitLabel: { x: PAGE_MARGIN, y: top, text: REPORT_MESSAGES.chart.units[section.unit] },
    ticks: scale.ticks.map((tick) => ({ y: yOf(tick), text: String(tick) })),
    labelRight: plot.x - 3,
    bars,
    labels,
    ...(target && { target }),
  };
}

/** Шапка первой страницы: заголовок, подзаголовок, место под QR, показатели, примечания. */
function layoutHeader(result: ReportResult, geometry: PageGeometry, measure: MeasureText): { items: PageItem[]; bottom: number } {
  const items: PageItem[] = [];
  const qrX = PAGE_MARGIN + geometry.contentWidth - QR_SLOT_SIZE;
  items.push({ kind: 'qrSlot', x: qrX, y: PAGE_MARGIN, size: QR_SLOT_SIZE });

  const textWidth = geometry.contentWidth - QR_SLOT_SIZE - QR_GAP;
  let y = PAGE_MARGIN;
  for (const line of wrapText(result.title, textWidth, TITLE_SIZE, true, measure, Number.POSITIVE_INFINITY)) {
    items.push({ kind: 'text', x: PAGE_MARGIN, y, text: line, size: TITLE_SIZE, bold: true });
    y += lineHeight(TITLE_SIZE);
  }
  y += 2;
  for (const subtitle of result.subtitle) {
    for (const line of wrapText(subtitle, textWidth, SUBTITLE_SIZE, false, measure, Number.POSITIVE_INFINITY)) {
      items.push({ kind: 'text', x: PAGE_MARGIN, y, text: line, size: SUBTITLE_SIZE, bold: false, muted: true });
      y += lineHeight(SUBTITLE_SIZE);
    }
  }
  y = Math.max(y, PAGE_MARGIN + QR_SLOT_SIZE) + BLOCK_GAP;

  // Показатели — плашками в ряд, лишние переносятся на следующий ряд.
  if (result.kpis.length > 0) {
    const perRow = Math.max(1, Math.floor((geometry.contentWidth + KPI_GAP) / (KPI_WIDTH + KPI_GAP)));
    result.kpis.forEach((kpi, index) => {
      const column = index % perRow;
      const row = Math.floor(index / perRow);
      items.push({
        kind: 'kpi',
        x: PAGE_MARGIN + column * (KPI_WIDTH + KPI_GAP),
        y: y + row * (KPI_HEIGHT + KPI_GAP),
        width: KPI_WIDTH,
        height: KPI_HEIGHT,
        kpi,
      });
    });
    y += Math.ceil(result.kpis.length / perRow) * (KPI_HEIGHT + KPI_GAP) - KPI_GAP + BLOCK_GAP;
  }

  for (const note of result.notes) {
    const lines = wrapText(
      note.text,
      geometry.contentWidth - 2 * NOTE_PADDING,
      NOTE_SIZE,
      false,
      measure,
      Number.POSITIVE_INFINITY,
    );
    const height = lines.length * lineHeight(NOTE_SIZE) + 2 * NOTE_PADDING;
    items.push({ kind: 'note', x: PAGE_MARGIN, y, width: geometry.contentWidth, height, tone: note.tone, lines, size: NOTE_SIZE });
    y += height + 4;
  }

  return { items, bottom: y + BLOCK_GAP - 4 };
}

/**
 * Раскладка всего отчёта по страницам. Правила (шаг 142):
 * заголовок таблицы — на каждой странице, раздел на следующей странице —
 * с «(продолжение)»; строка `group` не остаётся последней на странице.
 */
export function layoutReport(result: ReportResult, measure: MeasureText): ReportLayout {
  const geometry = pageGeometry(result.orientation);
  const pages: PageItem[][] = [];
  const header = layoutHeader(result, geometry, measure);
  let items: PageItem[] = header.items;
  let y = header.bottom;
  pages.push(items);

  const newPage = () => {
    items = [];
    pages.push(items);
    y = PAGE_MARGIN;
  };

  const sections = result.sections.filter((section) => !isReportSectionEmpty(section));
  if (sections.length === 0) {
    items.push({ kind: 'text', x: PAGE_MARGIN, y, text: REPORT_MESSAGES.pdf.noData, size: SUBTITLE_SIZE, bold: false });
    return { geometry, pages: pages.map((page) => ({ items: page })) };
  }

  const sectionTitleHeight = lineHeight(SECTION_TITLE_SIZE) + 4;
  for (const section of sections) {
    // График не делится: целиком с заголовком — здесь или на следующей странице.
    if (section.kind === 'chart') {
      if (y > PAGE_MARGIN && y + sectionTitleHeight + CHART_HEIGHT > geometry.bodyBottom) newPage();
      items.push({ kind: 'text', x: PAGE_MARGIN, y, text: section.title, size: SECTION_TITLE_SIZE, bold: true });
      y += sectionTitleHeight;
      items.push(layoutChart(section, y, geometry, measure));
      y += CHART_HEIGHT + BLOCK_GAP;
      continue;
    }

    const table = prepareTable(section, result.title, geometry, measure);

    const placeTitle = (continued: boolean) => {
      if (!continued && !table.hasOwnTitle) return;
      const text = continued ? REPORT_MESSAGES.pdf.continued(table.title) : table.title;
      items.push({ kind: 'text', x: PAGE_MARGIN, y, text, size: SECTION_TITLE_SIZE, bold: true });
      y += sectionTitleHeight;
    };
    const placeHeader = () => {
      items.push({ ...table.header, y });
      y += table.header.height;
    };
    const titleHeight = (continued: boolean) => (continued || table.hasOwnTitle ? sectionTitleHeight : 0);

    // Высота, которую строка `index` требует на текущей странице: группа — вместе со следующей.
    const needed = (index: number) => {
      const row = table.rows[index]!;
      const next = table.rows[index + 1];
      return row.rowKind === 'group' && next ? row.height + next.height : row.height;
    };

    // Раздел начинается там, где влезут его заголовок, шапка и первая строка; иначе — с новой страницы.
    if (y > PAGE_MARGIN && y + titleHeight(false) + table.header.height + needed(0) > geometry.bodyBottom) newPage();
    placeTitle(false);
    placeHeader();

    table.rows.forEach((row, index) => {
      if (y + needed(index) > geometry.bodyBottom) {
        newPage();
        placeTitle(true);
        placeHeader();
      }
      items.push({ ...row, y });
      y += row.height;
    });
    y += BLOCK_GAP;
  }

  return { geometry, pages: pages.map((page) => ({ items: page })) };
}
