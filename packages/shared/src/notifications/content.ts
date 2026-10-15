/**
 * Приоритет сообщения в очереди доставки (шаг 162): внутри получателя `alarm`
 * идёт раньше `normal`, тот — раньше `bulk`. От приоритета зависит и предел
 * повторов: тревога — 30 мин, обычное — 10 мин, массовое (отчёты) — 2 ч.
 */
export const NOTIFICATION_PRIORITIES = ['alarm', 'normal', 'bulk'] as const;
export type NotificationPriority = (typeof NOTIFICATION_PRIORITIES)[number];

/**
 * Сообщение без разметки канала (ADR-0034, п. 2): собирается один раз, канал сам
 * превращает его в свой вид (Telegram-HTML, письмо). Только **простой текст** —
 * экранирует транспорт. Тексты — из словарей (`NOTIFICATION_MESSAGES`).
 * Вложения (кадр, документ) — не здесь, а в сообщении очереди: это байты.
 */
export interface NotificationContent {
  /** Эмодзи: 🟢 ⛔ 🚨 …; пустая строка — без значка. */
  readonly icon: string;
  /** «Иванов Иван Иванович пришёл» — одна строка простого текста. */
  readonly title: string;
  /** «Главный вход · Снаружи → Офис», «08:57, 13 октября». */
  readonly lines: readonly string[];
  /** ISO-момент события. */
  readonly at: string;
  /** «С опозданием»: событие пришло позже, чем случилось. */
  readonly late: boolean;
  readonly priority: NotificationPriority;
  /** Ключ каталога триггеров; `null` — системное, проверка связи, отчёт. */
  readonly trigger: string | null;
}

/** Текст из словаря, из которого собирается `NotificationContent`: заголовок и строки ниже. */
export interface NotificationText {
  readonly title: string;
  readonly lines?: readonly string[];
}
