/** Часы задачи переноса и автоархива (шаг 235) — тест подставляет свои: «03:00», «текущий месяц». */
export const STORAGE_CLOCK = 'STORAGE_CLOCK';

export type StorageClock = { now(): Date };

export const SYSTEM_STORAGE_CLOCK: StorageClock = { now: () => new Date() };
