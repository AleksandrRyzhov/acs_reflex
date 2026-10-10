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
