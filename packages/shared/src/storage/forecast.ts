import { STORAGE_FILE_STORE_FIELDS, STORAGE_FILE_STORES, type StorageFileStore } from './overview';
import type { StorageSettingsValues } from './settings';

/**
 * Прогноз заполнения карты памяти (шаг 241, ADR-0048). Одна чистая функция для
 * сервера (предупреждение health по сохранённым срокам) и экрана (по введённым,
 * до «Сохранить») — два места не могут разойтись.
 */

/** Окно скорости роста: последние полные дни, сегодняшний неполный не в счёт. */
export const STORAGE_GROWTH_WINDOW_DAYS = 14;

/** Меньше дней наблюдения — прогноза нет: цифра была бы с потолка. */
export const STORAGE_GROWTH_MIN_DAYS = 7;

/** Дольше — «больше 10 лет»: точнее никто не загадывает. */
export const STORAGE_FORECAST_MAX_DAYS = 3650;

/**
 * «Карта заполнилась» — свободного меньше этого: кадры проходов перестают
 * сохраняться (`lowSpace`, ADR-0017, п. 7), health ставит `disk.low`.
 */
export const STORAGE_FORECAST_RESERVE_BYTES = 1024 ** 3;

/** Меньше стольких дней до заполнения — замечание `disk.fillingSoon` на главной и в рассылке (шаг 242). */
export const STORAGE_FORECAST_WARN_DAYS = 30;

/** Меньше — `disk.fillingFast`, красным. */
export const STORAGE_FORECAST_URGENT_DAYS = 7;

/** Рост хранилища файлов в среднем за день окна. */
export type StorageFilesGrowth = { bytesPerDay: number; filesPerDay: number };

/** Рост журнала событий в день (`rowsPerDay` — по оценке `reltuples`). */
export type StorageEventsGrowth = { bytesPerDay: number; rowsPerDay: number };

/**
 * Скорость роста данных (`GET /storage`, поле `growth`). `observedDays` — сколько
 * дней система наблюдается, не больше окна: меньше `STORAGE_GROWTH_MIN_DAYS` —
 * прогноза нет.
 */
export type StorageGrowth = {
  observedDays: number;
  files: Record<StorageFileStore, StorageFilesGrowth>;
  events: StorageEventsGrowth;
};

export type StorageForecastInput = {
  /** Свободно на карте сейчас, байт. */
  freeBytes: number;
  /** Занято хранилищем сейчас, байт. */
  files: Record<StorageFileStore, number>;
  growth: StorageGrowth;
};

export type StorageForecast =
  | { status: 'insufficientData'; daysToWait: number }
  | {
      status: 'ready';
      /** Дней до заполнения (0 — уже); `null` — дольше `STORAGE_FORECAST_MAX_DAYS` или никогда. */
      daysLeft: number | null;
      /** Потолок хранилища при его сроке: рост в день × срок, байт. */
      ceilings: Record<StorageFileStore, number>;
    };

/**
 * На сколько дней хватит карты (ADR-0048, п. 5–7).
 *
 * - Хранилище со сроком растёт до потолка «рост × срок» и останавливается:
 *   уборка удаляет столько же, сколько появляется. Прибавит оно
 *   `max(0, потолок − занято)` — освобождение после уменьшения срока не
 *   засчитывается, прогноз осторожный.
 * - Журнал растёт без предела. Остальное (ОС, база без журнала) — постоянно.
 * - Заполнится — свободного станет меньше резерва `STORAGE_FORECAST_RESERVE_BYTES`.
 *
 * Свободное место убывает кусочно-линейно: скорость падает, когда очередное
 * хранилище выходит на свой потолок.
 */
export function forecastStorageFill(input: StorageForecastInput, settings: StorageSettingsValues): StorageForecast {
  const { growth } = input;
  if (growth.observedDays < STORAGE_GROWTH_MIN_DAYS) {
    return { status: 'insufficientData', daysToWait: Math.ceil(STORAGE_GROWTH_MIN_DAYS - growth.observedDays) };
  }

  const ceilings = {} as Record<StorageFileStore, number>;
  // Хранилища, которым ещё есть куда расти: скорость и через сколько дней упрутся в потолок.
  const growing: { rate: number; until: number }[] = [];
  for (const store of STORAGE_FILE_STORES) {
    const rate = Math.max(0, growth.files[store].bytesPerDay);
    const retention = settings[STORAGE_FILE_STORE_FIELDS[store]] ?? 0;
    const ceiling = rate * retention;
    ceilings[store] = ceiling;
    const headroom = ceiling - input.files[store];
    if (rate > 0 && headroom > 0) growing.push({ rate, until: headroom / rate });
  }

  return { status: 'ready', daysLeft: daysUntilFull(input.freeBytes - STORAGE_FORECAST_RESERVE_BYTES, growing, growth.events.bytesPerDay), ceilings };
}

function daysUntilFull(budget: number, growing: { rate: number; until: number }[], journalRate: number): number | null {
  if (budget <= 0) return 0;
  growing.sort((a, b) => a.until - b.until);

  let day = 0;
  let used = 0;
  let rate = Math.max(0, journalRate) + growing.reduce((sum, item) => sum + item.rate, 0);
  for (const item of growing) {
    const reached = used + rate * (item.until - day);
    if (reached >= budget) return capped(day + (budget - used) / rate);
    used = reached;
    day = item.until;
    rate -= item.rate;
  }
  // Все хранилища в потолках — дальше растёт только журнал.
  if (rate <= 1e-9) return null;
  return capped(day + (budget - used) / rate);
}

function capped(days: number): number | null {
  return days > STORAGE_FORECAST_MAX_DAYS ? null : Math.floor(days);
}

/** Потолок хранилища при сроке `retentionDays`: рост в день × срок (для подписи под полем срока). */
export function storageCeiling(growth: StorageFilesGrowth, retentionDays: number): number {
  return Math.max(0, growth.bytesPerDay) * Math.max(0, retentionDays);
}
