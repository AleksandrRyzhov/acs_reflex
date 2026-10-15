import type {
  DeliveryChannel,
  DeliverySourceKind,
  NotificationContent,
  NotificationRecipientStatus,
  TelegramChatKind,
} from '@reflex/shared';

/**
 * Кому транспорт отправляет: получатель, прочитанный в момент отправки, или —
 * только для ответов бота — чат Telegram без получателя (`id: null`).
 */
export interface ActiveRecipient {
  readonly id: string | null;
  readonly name: string;
  readonly channel: DeliveryChannel;
  readonly telegramChatId: bigint | null;
  readonly telegramKind: TelegramChatKind | null;
}

/** Получатель из кэша — с любым статусом: «не активен» тоже попадает в журнал отправки с именем. */
export interface RecipientSnapshot extends ActiveRecipient {
  readonly id: string;
  readonly status: NotificationRecipientStatus;
}

/**
 * Ответ бота в чат (шаг 160): чат мог ещё не стать получателем («Запрос
 * отправлен…», справка) или уже перестать им быть («Подключение отклонено»),
 * поэтому адресуется напрямую, без проверки статуса получателя.
 */
export interface DirectTelegramChat {
  readonly chatId: bigint;
  /** Для журнала отправки: имя получателя или название чата из Telegram. */
  readonly name: string;
  readonly recipientId: string | null;
}

interface OutgoingNotificationBase {
  readonly content: NotificationContent;
  /** Ленивая загрузка кадра: `null` — кадра нет, уходит текст. */
  readonly photo?: () => Promise<Uint8Array | null>;
  readonly document?: { readonly name: string; readonly mime: string; readonly bytes: Uint8Array };
  readonly source: { readonly kind: DeliverySourceKind; readonly id?: string; readonly label: string };
  readonly createdAt: Date;
}

/** Сообщение очереди: получателю из таблицы или (ответ бота) прямо в чат Telegram. */
export type OutgoingNotification = OutgoingNotificationBase &
  (
    | { readonly recipientId: string; readonly telegramChat?: undefined }
    | { readonly recipientId?: undefined; readonly telegramChat: DirectTelegramChat }
  );

export interface NotificationTransport {
  readonly channel: DeliveryChannel;
  /** Отправить одно сообщение; бросает `DeliveryError` с классом ошибки. */
  send(recipient: ActiveRecipient, message: OutgoingNotification): Promise<void>;
  /** Минимальный интервал между сообщениями одному получателю, мс. */
  pacing(recipient: ActiveRecipient): { spacingMs: number };
  /** Сколько сообщений канала одновременно в полёте всего. */
  readonly maxInFlight: number;
}

/**
 * Класс ошибки доставки — транспорт переводит ответ своего канала, очередь
 * решает, что делать (шаг 162, п. 3):
 * - `rateLimited` — пауза получателя на `retryAfterMs`, потом то же сообщение;
 * - `temporary` — повтор с отсрочкой 2, 4, 8 … 60 с до предела приоритета;
 * - `recipientGone` — получатель → `status`, его очередь очищается;
 * - `recipientMoved` — адрес сменился (группа стала супергруппой), повтор сразу;
 * - `channelDown` — пауза всего канала на 60 с;
 * - `rejected` — выбросить, код — в журнал.
 */
export type DeliveryErrorKind =
  | 'rateLimited'
  | 'temporary'
  | 'recipientGone'
  | 'recipientMoved'
  | 'channelDown'
  | 'rejected';

export class DeliveryError extends Error {
  readonly retryAfterMs?: number;
  readonly goneStatus?: 'blocked' | 'left';
  readonly movedToChatId?: bigint;

  private constructor(
    readonly kind: DeliveryErrorKind,
    /** Код канала для журнала: `429`, `403`, `network`…; ни текстов, ни адресов. */
    readonly code: string,
    details: { retryAfterMs?: number; goneStatus?: 'blocked' | 'left'; movedToChatId?: bigint } = {},
  ) {
    super(`Delivery failed: ${kind} ${code}`);
    this.name = 'DeliveryError';
    if (details.retryAfterMs !== undefined) this.retryAfterMs = details.retryAfterMs;
    if (details.goneStatus !== undefined) this.goneStatus = details.goneStatus;
    if (details.movedToChatId !== undefined) this.movedToChatId = details.movedToChatId;
  }

  static rateLimited(retryAfterMs: number, code: string): DeliveryError {
    return new DeliveryError('rateLimited', code, { retryAfterMs });
  }

  static temporary(code: string): DeliveryError {
    return new DeliveryError('temporary', code);
  }

  static recipientGone(status: 'blocked' | 'left', code: string): DeliveryError {
    return new DeliveryError('recipientGone', code, { goneStatus: status });
  }

  static recipientMoved(telegramChatId: bigint, code: string): DeliveryError {
    return new DeliveryError('recipientMoved', code, { movedToChatId: telegramChatId });
  }

  static channelDown(code: string): DeliveryError {
    return new DeliveryError('channelDown', code);
  }

  static rejected(code: string): DeliveryError {
    return new DeliveryError('rejected', code);
  }
}

/**
 * Где очередь читает получателей и куда сообщает об их потере. Реализация —
 * `NotificationRecipientDirectory` (кэш в памяти, БД); тесты очереди
 * подставляют свою.
 */
export interface RecipientDirectory {
  /** Получатель с любым статусом; `null` — удалён. */
  find(id: string): Promise<RecipientSnapshot | null>;
  /** Канал сообщил, что получателя больше нет: статус и аудит `notificationRecipient.lost`. */
  markGone(recipient: ActiveRecipient & { id: string }, status: 'blocked' | 'left'): Promise<void>;
  /** Адрес получателя сменился в БД без аудита (миграция чата) — перечитать. */
  forget(id: string): void;
}

/** DI-токен справочника получателей очереди. */
export const RECIPIENT_DIRECTORY = Symbol('RECIPIENT_DIRECTORY');
