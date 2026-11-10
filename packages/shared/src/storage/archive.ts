import { z } from 'zod';
import type { ErrorCode } from '../errors/codes';

/**
 * Архив журнала событий (шаг 235, ADR-0047, п. 8–15, 19): перенос месяцев
 * журнала в `events_archive` и возврат. Месяц в API — строка `ГГГГ-ММ`, по UTC,
 * как партиции журнала.
 */
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export const archiveMonthSchema = z.string().regex(MONTH, 'Месяц — в виде ГГГГ-ММ');

/** `POST /storage/events-archive/archive`: перенести в архив месяцы **до** `before`, не включая его. */
export const archiveStartSchema = z.object({ before: archiveMonthSchema });

/** `POST /storage/events-archive/restore`: вернуть из архива месяцы **с** `from`, включая его. */
export const restoreStartSchema = z.object({ from: archiveMonthSchema });

export type ArchiveStartDto = z.infer<typeof archiveStartSchema>;
export type RestoreStartDto = z.infer<typeof restoreStartSchema>;

export type ArchiveJobKind = 'archive' | 'restore';

export type ArchiveJobStatus = 'running' | 'done' | 'failed';

/**
 * Задача переноса или возврата (ADR-0047, п. 14). В памяти сервера, одна за
 * раз; последняя помнится до следующей.
 *
 * - `months` — по порядку переноса: архив — от самого старого, возврат — от самого нового;
 * - `done` — сколько месяцев перенесено; `current` — месяц, который переносится сейчас;
 * - `error` — сбой месяца `current`: задача остановлена, перенесённые раньше остались;
 * - `actor` — `null`: автоархив (система).
 */
export type ArchiveJob = {
  id: string;
  kind: ArchiveJobKind;
  months: string[];
  done: number;
  current: string | null;
  status: ArchiveJobStatus;
  error?: { code: ErrorCode; message: string };
  startedAt: string;
  finishedAt?: string;
  actor: { id: string; name: string } | null;
};

/** Ход задачи в транзитном кадре `storage.archiveProgress`. */
export type ArchiveProgress = { done: number; total: number; month: string };

/** Ответ `GET /events-archive/state`: граница архива `ГГГГ-ММ-01` — первый месяц не в архиве; `null` — архив пуст. */
export type EventsArchiveStateResponse = { boundary: string | null };

/** Что унёс бы автоархив с новым сроком (предпросмотр `POST /storage/settings/preview`). */
export type StorageArchivePreview = { months: string[]; estimatedRows: number };

/** Месяц `ГГГГ-ММ` → первое число месяца по UTC. */
export function archiveMonthStart(month: string): Date {
  const [year, monthNumber] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(year, monthNumber - 1, 1));
}

/** Дата → месяц `ГГГГ-ММ` по UTC. */
export function archiveMonthOf(date: Date): string {
  return date.toISOString().slice(0, 7);
}

/** Месяц `ГГГГ-ММ`, сдвинутый на `count` месяцев. */
export function addArchiveMonths(month: string, count: number): string {
  const start = archiveMonthStart(month);
  return archiveMonthOf(new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + count, 1)));
}
