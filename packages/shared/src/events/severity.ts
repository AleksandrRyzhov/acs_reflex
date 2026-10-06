/**
 * Важность события в журнале — общая шкала для записей аудита и кодов
 * терминала (ADR-0023, п. 10). `alarm` — требует внимания оператора сейчас
 * (взлом двери, подмена терминала); `warning` — отказ или неисправность;
 * `info` — остальное.
 */
export const EVENT_SEVERITIES = ['info', 'warning', 'alarm'] as const;

export type EventSeverity = (typeof EVENT_SEVERITIES)[number];
