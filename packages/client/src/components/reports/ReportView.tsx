import { Alert, Anchor, Button, Group, Paper, SimpleGrid, Skeleton, Stack, Table, Text, Title, Tooltip, UnstyledButton } from '@mantine/core';
import {
  REPORT_COMPACT_COLUMNS,
  UI_MESSAGES,
  isReportSectionEmpty,
  type ReportCell,
  type ReportColumn,
  type ReportKpi,
  type ReportResult,
  type ReportRow,
  type ReportTableSection,
  type ReportTone,
} from '@reflex/shared';
import { Link } from '@tanstack/react-router';
import { useMediaQuery } from '@mantine/hooks';
import { useMemo, useState } from 'react';
import { usePermission } from '../../hooks/usePermission';
import { formatDateTime } from '../../lib/format';
import { EmptyBlock } from '../common/EmptyBlock';
import { IconChevronDown, IconChevronUp, IconReport } from '../icons';
import { toLocalValue } from '../journal/journal-search';
import { ReportChart } from './ReportChart';

const T = UI_MESSAGES.reports;

/** Строк таблицы за один показ: длинный отчёт (до 10 000 строк) не рисуется целиком. */
const PAGE_ROWS = 200;
/** Ширина таблицы на единицу `weight`: уже — прокручивается таблица, а не страница. */
const PX_PER_WEIGHT = 64;
/** Компактный раздел (сетка табеля: 31 день и итоги) — уже: колонка дня ~36 px под «8:10». */
const PX_PER_WEIGHT_COMPACT = 36;
/** Вес прилипшей первой колонки компактного раздела на узком экране: ~108 px, ФИО переносится. */
const NARROW_STICKY_WEIGHT = 3;
const MIN_TABLE_WIDTH = 600;
const NOWRAP_KINDS: ReadonlySet<ReportColumn['kind']> = new Set(['number', 'duration', 'time', 'date', 'datetime']);

const KPI_COLORS: Record<ReportTone, string | undefined> = {
  default: undefined,
  success: 'green',
  warning: 'orange',
  danger: 'red',
  muted: 'dimmed',
};

/**
 * Результат отчёта на экране (шаг 144, ADR-0029, п. 1) — общий для всех
 * отчётов: подзаголовок, показатели, примечания, разделы — таблицы и графики (шаг 156). О
 * конкретных отчётах не знает: всё берёт из `ReportResult`. Примечание
 * `archiveNotIncluded` (ADR-0047, п. 17) — с кнопкой «Показать с архивом»,
 * если экран её даёт (`onShowArchive`).
 */
export function ReportView({ result, onShowArchive }: { result: ReportResult; onShowArchive?: () => void }) {
  const empty = result.rowCount === 0 && result.sections.every(isReportSectionEmpty);

  return (
    <Stack gap="md">
      <Group justify="space-between" align="flex-start" gap="xs" wrap="wrap">
        <Stack gap={2} style={{ minWidth: 0 }}>
          {result.subtitle.map((line) => (
            <Text key={line} size="sm">
              {line}
            </Text>
          ))}
        </Stack>
        <Text size="xs" c="dimmed">
          {T.generatedAt(formatDateTime(result.generatedAt))}
        </Text>
      </Group>

      {result.kpis.length > 0 && (
        <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm">
          {result.kpis.map((kpi) => (
            <KpiTile key={kpi.label} kpi={kpi} />
          ))}
        </SimpleGrid>
      )}

      {result.notes.map((note) => (
        <Alert key={note.text} variant="light" color={note.tone === 'warning' ? 'orange' : 'gray'}>
          <Stack gap="xs" align="flex-start">
            <span>{note.text}</span>
            {note.kind === 'archiveNotIncluded' && onShowArchive && (
              <Button variant="subtle" size="compact-sm" onClick={onShowArchive}>
                {T.archiveShow}
              </Button>
            )}
          </Stack>
        </Alert>
      ))}

      {empty ? (
        <EmptyBlock icon={<IconReport size={22} />} title={T.empty} description={T.emptyHint} />
      ) : (
        // key — новый результат начинает с первых строк и без сортировки.
        result.sections.map((section) =>
          section.kind === 'chart' ? (
            <ReportChart key={`${result.generatedAt}-${section.id}`} section={section} />
          ) : (
            <TableSection key={`${result.generatedAt}-${section.id}`} section={section} />
          ),
        )
      )}
    </Stack>
  );
}

/** Пока отчёт считается впервые: плашки и таблица на 5 строк — экран не прыгает, когда придут данные. */
export function ReportViewSkeleton() {
  return (
    <Stack gap="md">
      <Skeleton h={14} w="40%" />
      <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="sm">
        {[0, 1, 2, 3].map((index) => (
          <Skeleton key={index} h={76} radius="lg" />
        ))}
      </SimpleGrid>
      <Paper withBorder p="md">
        <Stack gap="sm">
          {[0, 1, 2, 3, 4].map((index) => (
            <Skeleton key={index} h={20} />
          ))}
        </Stack>
      </Paper>
    </Stack>
  );
}

function KpiTile({ kpi }: { kpi: ReportKpi }) {
  return (
    <Paper withBorder p="md">
      <Text fz={26} fw={700} lh={1.2} c={KPI_COLORS[kpi.tone ?? 'default']}>
        {kpi.value}
      </Text>
      <Text size="sm" c="dimmed">
        {kpi.label}
      </Text>
    </Paper>
  );
}

type SortState = { key: string; desc: boolean } | null;

function TableSection({ section }: { section: ReportTableSection }) {
  const [sort, setSort] = useState<SortState>(null);
  const [limit, setLimit] = useState(PAGE_ROWS);
  const { body, footer, dataCount } = useMemo(() => orderRows(section.rows, sort), [section.rows, sort]);
  // Больше REPORT_COMPACT_COLUMNS колонок — мелкий шрифт, первая колонка (ФИО) прилипает при прокрутке вбок.
  const compact = section.columns.length > REPORT_COMPACT_COLUMNS;
  const narrow = useMediaQuery('(max-width: 48em)') ?? false;
  // Телефон: прилипшая колонка ФИО — не больше трети экрана, иначе рядом виден один-два дня.
  const weightOf = (column: ReportColumn, index: number) =>
    compact && narrow && index === 0 ? Math.min(column.weight, NARROW_STICKY_WEIGHT) : column.weight;
  const totalWeight = section.columns.reduce((sum, column, index) => sum + weightOf(column, index), 0);
  const shownRows = takeRows(body, limit);
  const shown = Math.min(limit, dataCount);

  // Нажатие: по возрастанию → по убыванию → как прислал сервер.
  const toggle = (key: string) =>
    setSort((prev) => (prev?.key !== key ? { key, desc: false } : prev.desc ? null : { key, desc: true }));

  return (
    <Stack gap="xs">
      {section.title && <Title order={4}>{section.title}</Title>}

      {section.rows.length === 0 ? (
        <EmptyBlock icon={<IconReport size={22} />} title={T.empty} description={T.emptyHint} />
      ) : (
        <Table.ScrollContainer
          minWidth={Math.max(MIN_TABLE_WIDTH, totalWeight * (compact ? PX_PER_WEIGHT_COMPACT : PX_PER_WEIGHT))}
          type="native"
        >
          <Table
            striped
            highlightOnHover
            fz={compact ? 'xs' : undefined}
            horizontalSpacing={compact ? 6 : undefined}
            className={compact ? 'rx-report-compact rx-report-sticky-first' : undefined}
          >
            <Table.Thead>
              <Table.Tr>
                {section.columns.map((column, index) => (
                  <Table.Th
                    key={column.key}
                    w={`${(weightOf(column, index) / totalWeight) * 100}%`}
                    ta={alignOf(column)}
                    className={column.headerTone && column.headerTone !== 'default' ? `rx-report-head--${column.headerTone}` : undefined}
                  >
                    <UnstyledButton className="rx-sort" data-active={sort?.key === column.key || undefined} onClick={() => toggle(column.key)}>
                      {column.title}
                      {sort?.key === column.key &&
                        (sort.desc ? <IconChevronDown size={14} stroke={2.25} /> : <IconChevronUp size={14} stroke={2.25} />)}
                    </UnstyledButton>
                  </Table.Th>
                ))}
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {shownRows.map((row, index) => (
                <ReportTableRow key={index} row={row} columns={section.columns} />
              ))}
            </Table.Tbody>
            {footer.length > 0 && (
              <Table.Tfoot>
                {footer.map((row, index) => (
                  <ReportTableRow key={index} row={row} columns={section.columns} />
                ))}
              </Table.Tfoot>
            )}
          </Table>
        </Table.ScrollContainer>
      )}

      {dataCount > PAGE_ROWS && (
        <Group justify="space-between" gap="sm">
          <Text size="sm" c="dimmed">
            {T.shownRows(shown, dataCount)}
          </Text>
          {shown < dataCount && (
            <Button variant="default" size="xs" onClick={() => setLimit((prev) => prev + PAGE_ROWS)}>
              {T.showMore(Math.min(PAGE_ROWS, dataCount - shown))}
            </Button>
          )}
        </Group>
      )}
    </Stack>
  );
}

function ReportTableRow({ row, columns }: { row: ReportRow; columns: readonly ReportColumn[] }) {
  if (row.kind === 'group') {
    return (
      <Table.Tr className="rx-report-group">
        <Table.Td colSpan={columns.length}>
          {/* Отдельный элемент — в компактной сетке заголовок группы прилипает слева при прокрутке. */}
          <span className="rx-report-group-title">{row.title}</span>
        </Table.Td>
      </Table.Tr>
    );
  }

  return (
    <Table.Tr className={row.kind === 'total' ? 'rx-report-total' : undefined}>
      {columns.map((column) => {
        const cell = row.cells[column.key];
        return (
          <Table.Td key={column.key} ta={alignOf(column)} className={cellClass(column, cell)}>
            {cell ? <CellContent cell={cell} /> : null}
          </Table.Td>
        );
      })}
    </Table.Tr>
  );
}

/** Текст ячейки, ссылка (если есть право на экран, куда она ведёт) и подсказка. */
function CellContent({ cell }: { cell: ReportCell }) {
  const canPersonas = usePermission('personas.view');
  const canJournal = usePermission('journal.view');
  const link = cell.link;

  let content = <>{cell.text}</>;
  if (link?.kind === 'persona' && canPersonas) {
    content = (
      <Anchor
        fz="inherit"
        c="inherit"
        underline="hover"
        renderRoot={(props) => <Link {...props} to="/personas/$personaId" params={{ personaId: link.personaId }} />}
      >
        {cell.text}
      </Anchor>
    );
  } else if (link?.kind === 'journal' && canJournal) {
    content = (
      <Anchor
        fz="inherit"
        c="inherit"
        underline="hover"
        renderRoot={(props) => (
          <Link
            {...props}
            to="/journal"
            search={{
              persona: link.personaId,
              device: link.deviceId,
              period: 'custom',
              from: toLocalValue(new Date(link.from)),
              to: toLocalValue(new Date(link.to)),
            }}
          />
        )}
      >
        {cell.text}
      </Anchor>
    );
  }

  return cell.hint ? (
    <Tooltip label={cell.hint}>
      <span>{content}</span>
    </Tooltip>
  ) : (
    content
  );
}

/** Дата, время и числа не переносятся — «01.10.2026 04:48» в одну строку; тон — цветом палитры. */
function cellClass(column: ReportColumn, cell: ReportCell | undefined): string | undefined {
  const classes = [
    NOWRAP_KINDS.has(column.kind) ? 'rx-col-nowrap' : null,
    cell?.tone && cell.tone !== 'default' ? `rx-report-cell--${cell.tone}` : null,
  ].filter(Boolean);
  return classes.length > 0 ? classes.join(' ') : undefined;
}

function alignOf(column: ReportColumn): 'left' | 'right' | 'center' {
  return column.align ?? (column.kind === 'number' || column.kind === 'duration' ? 'right' : 'left');
}

/**
 * Порядок строк: сортируются строки данных внутри своей группы (заголовок
 * группы остаётся на месте), итог группы — после её строк. Итоги в конце
 * таблицы — в подвал: видны всегда, даже когда показана только часть строк.
 */
function orderRows(rows: readonly ReportRow[], sort: SortState) {
  let tail = rows.length;
  while (tail > 0 && rows[tail - 1]!.kind === 'total') tail--;
  const footer = rows.slice(tail);

  const body: ReportRow[] = [];
  let block: ReportRow[] = [];
  let blockTotals: ReportRow[] = [];
  const flush = () => {
    if (sort) block.sort((a, b) => compareCells(a.cells[sort.key], b.cells[sort.key], sort.desc));
    body.push(...block, ...blockTotals);
    block = [];
    blockTotals = [];
  };
  for (const row of rows.slice(0, tail)) {
    if (row.kind === 'group') {
      flush();
      body.push(row);
    } else if (row.kind === 'total') {
      blockTotals.push(row);
    } else {
      block.push(row);
    }
  }
  flush();

  return { body, footer, dataCount: body.filter((row) => row.kind === 'data').length };
}

/** Первые `limit` строк данных вместе с заголовками и итогами их групп. */
function takeRows(rows: readonly ReportRow[], limit: number): ReportRow[] {
  const result: ReportRow[] = [];
  let data = 0;
  for (const row of rows) {
    // Итог последней показанной группы остаётся, заголовок следующей без строк — нет.
    if (data === limit && row.kind !== 'total') break;
    if (row.kind === 'data') data++;
    result.push(row);
  }
  return result;
}

/** По `sort` ячейки, без него — по тексту; пустые — в конце при любом направлении. */
function compareCells(a: ReportCell | undefined, b: ReportCell | undefined, desc: boolean): number {
  const left = a?.sort ?? a?.text ?? null;
  const right = b?.sort ?? b?.text ?? null;
  if (left === null || right === null) return left === right ? 0 : left === null ? 1 : -1;
  const order =
    typeof left === 'number' && typeof right === 'number'
      ? left - right
      : String(left).localeCompare(String(right), 'ru', { numeric: true });
  return desc ? -order : order;
}
