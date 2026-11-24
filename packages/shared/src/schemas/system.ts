import type { BackupStatus } from './backup';

/**
 * Раздел «Система» (`GET /api/system`, право `system.view`): то, что
 * администратору объекта нужно для поддержки, — версия, лицензия, часы и
 * часовой пояс сервера. Состояние (база, диск, проблемы) — `/api/health`.
 */
export interface SystemInfo {
  version: string;
  /** Время сервера, ISO. */
  serverTime: string;
  /** Часовой пояс сервера (IANA): от него «сегодня» в сроках доступа. */
  timeZone: string;
  /** Смещение пояса от UTC сейчас, минуты. */
  utcOffsetMinutes: number;
  /** `null` — система не активирована. */
  license: SystemLicenseInfo | null;
  /**
   * Резервное копирование (шаг 83). `configured: false` — на этой машине не
   * ведётся; `status: null` — ведётся, но копий ещё не было или файл состояния
   * не прочитать.
   */
  backup: { configured: false } | { configured: true; status: BackupStatus | null };
  /** Публичный ключ подписи документов отчётов (Ed25519, base64url; шаг 143, ADR-0030). */
  reportSigningKey: string;
}

export interface SystemLicenseInfo {
  licenseId: string;
  activatedAt: string;
  /** Оборудование частично заменено — работает grace-период. */
  degraded: boolean;
  /** Ограниченный режим (ADR-0027). */
  restricted: boolean;
  /** Сколько дней grace-периода осталось; `null` — не идёт. */
  graceDaysLeft: number | null;
}

/** Имя кадра в потоке мониторинга (`GET /api/system/metrics/stream`). */
export const SYSTEM_METRICS_EVENT = 'system.metrics';

/**
 * Период кадров мониторинга. Чаще человеку не нужно, а снимок — это чтение
 * `/proc`, `/sys` и `statfs`: в память ядра, не на SD-карту.
 */
export const SYSTEM_METRICS_INTERVAL_MS = 2_000;

/**
 * Кадр мониторинга сервера (раздел «Система», вкладка «Мониторинг», право
 * `system.view`). Идёт отдельным потоком, только пока вкладка открыта хотя бы
 * у одного зрителя (ADR-0028). Скорости и загрузка процессора — за интервал
 * между кадрами: в первом кадре сравнивать не с чем, там `null`.
 */
export interface SystemMetrics {
  /** Момент снимка, ISO. */
  sampledAt: string;
  cpu: {
    /** Загрузка всех ядер за интервал, %. */
    usagePercent: number | null;
    cores: number;
    /** Средняя длина очереди за 1, 5 и 15 минут; `null` — ОС её не считает (Windows). */
    loadAverage: { one: number; five: number; fifteen: number } | null;
    /** Самая горячая термозона, °C; `null` — датчика нет. */
    temperatureCelsius: number | null;
  };
  /** Оперативная память: занято = всего − доступно (кэш ФС не считается занятым). */
  memory: { totalBytes: number; usedBytes: number };
  /** Подкачка; `null` — её нет или ОС не сообщает. */
  swap: { totalBytes: number; usedBytes: number } | null;
  /** Диск с данными (кадры проходов, фото; на Pi там же база); `null` — не прочитать. */
  disk: { totalBytes: number; usedBytes: number; freeBytes: number } | null;
  /** Сетевые интерфейсы, кроме петли и виртуальных Docker; `null` — ОС не сообщает (не Linux). */
  network: SystemNetworkInterface[] | null;
  /** Процесс сервера приложения. */
  process: { rssBytes: number; uptimeSeconds: number };
  systemUptimeSeconds: number;
  /** Задержка цикла событий процесса сервера; `null` — первое окно замера ещё не прошло. */
  eventLoop: EventLoopLag | null;
}

/**
 * Насколько цикл событий сервера запаздывает за последнюю минуту, мс с одним знаком.
 * Цикл занят (PDF, табель) — звук домофона заикается, проходы опаздывают в журнал.
 */
export interface EventLoopLag {
  /** Худшее запаздывание за минуту. */
  maxMs: number;
  /** Худший из 99-х процентилей окон за минуту: процентили окон не складываются, берётся с запасом. */
  p99Ms: number;
  /** За сколько секунд показатель (окна, что уже прошли, — до минуты). */
  windowSeconds: number;
}

export interface SystemNetworkInterface {
  name: string;
  rxBytesPerSecond: number | null;
  txBytesPerSecond: number | null;
  /** Скорость канала, бит/с; `null` — интерфейс её не сообщает (Wi-Fi, виртуальный). */
  linkSpeedBitsPerSecond: number | null;
}
