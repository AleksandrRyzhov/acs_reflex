import type { ReportQueryDto, ReportResult, ReportType, ResolvedReportPeriod } from '@reflex/shared';
import type { Prisma } from '../../../generated/prisma/client';
import type { TransactionClient } from '../../database/transaction.types';
import type { PassageScope } from './sql/effective-passages.sql';

/** Часовой пояс отчётов — пояс сервера; тесты подставляют `Europe/Moscow` и не зависят от машины. */
export const REPORT_TIME_ZONE = Symbol('REPORT_TIME_ZONE');

/** «Сейчас» отчётов (шаг 155): «Не пришли сегодня» зависит от минуты формирования — тест подставляет свою. */
export const REPORT_CLOCK = Symbol('REPORT_CLOCK');
export type ReportClock = () => Date;

/** Строк на экран (ADR-0029, п. 5); тест лимита подставляет маленькое число. */
export const REPORT_ROW_LIMIT = Symbol('REPORT_ROW_LIMIT');

/** Строк в PDF (шаг 142, 20 000); сверх — `reports.tooLarge`. Тест лимита подставляет маленькое число. */
export const REPORT_PDF_ROW_LIMIT = Symbol('REPORT_PDF_ROW_LIMIT');

/** Всё, что отчёт получает от каркаса: границы, область и транзакцию чтения уже готовы. */
export interface ReportContext {
  /** Транзакция `READ ONLY` с `statement_timeout` — только чтение. */
  readonly tx: TransactionClient;
  /** У отчёта без поля `period` (присутствие) — сегодняшний день; такой отчёт его не читает. */
  readonly period: ResolvedReportPeriod;
  /** Подразделения уже раскрыты, если `includeNested`. */
  readonly scope: PassageScope;
  readonly query: ReportQueryDto;
  readonly timeZone: string;
  readonly now: Date;
  /** 10 000 для экрана, 20 000 для PDF. */
  readonly rowLimit: number;
  /** Строки периода и области — общие для всех отчётов, готовые для `ReportResult.subtitle`. */
  readonly subtitle: readonly string[];
  /** Отчёт строится вместе с архивом журнала (`archive=1`, ADR-0047, п. 17). */
  readonly includeArchive: boolean;
  /** Источник строк журнала — `eventsSourceSql(includeArchive)`; он же в `scope.source`. */
  readonly eventsSource: Prisma.Sql;
  /** Граница архива на момент запроса; `null` — архив пуст. */
  readonly archiveBoundary: Date | null;
}

/**
 * Отчёт (ADR-0029, п. 1): функция сервера → `ReportResult`. Новый отчёт —
 * строка в `REPORT_CATALOG`, тексты в `REPORT_MESSAGES`, определение здесь,
 * маршрут в контроллере; ни разметки, ни PDF-кода.
 */
export interface ReportDefinition<T extends ReportType> {
  readonly type: T;
  run(ctx: ReportContext): Promise<ReportResult>;
}
