import type {
  DeliveryChannel,
  DeliverySourceKind,
  NotificationContent,
  NotificationRecipientStatus,
  TelegramChatKind,
} from '@reflex/shared';
import type { PassagePhotoKey } from '../../devices/events/passage-photo-storage';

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
  /** Почта (шаг 170): адрес получателя. */
  readonly email: string | null;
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

/**
 * Письмо с кодом подтверждения адреса (шаг 170): получатель ещё в
 * `pendingCode`, поэтому письмо адресуется напрямую, в обход «только активным».
 */
export interface DirectEmail {
  readonly address: string;
  readonly name: string;
  readonly recipientId: string;
}

/** Строка письма-сводки (шаг 170): время, событие, дверь, направление — уже текстом. */
export interface MailDigestRow {
  readonly time: string;
  readonly icon: string;
  readonly event: string;
  readonly door: string | null;
  readonly direction: string | null;
  /** У события есть кадр в журнале (в сводку он не вкладывается). */
  readonly photo: boolean;
}

/**
 * Вид письма, которого нет в `NotificationContent` (шаг 170): письмо с кодом и
 * сводка. Такие сообщения уходят только почтой.
 */
export type MailLayout =
  | { readonly kind: 'code'; readonly code: string }
  | {
      readonly kind: 'digest';
      readonly ruleName: string;
      /** Всего событий в сводке; строк — не больше 200, остальное — «и ещё N». */
      readonly count: number;
      readonly from: string;
      readonly to: string;
      readonly rows: readonly MailDigestRow[];
    };

/** Ушедшее позже этого срока после постановки — с пометкой «доставлено с задержкой» (ADR-0035, п. 5). */
export const DELAYED_AFTER_MS = 5 * 60_000;

/** Документ-вложение; у отчёта (шаг 166) — номер для проверки подлинности (ADR-0030). */
export interface OutgoingDocument {
  readonly name: string;
  readonly mime: string;
  readonly bytes: Uint8Array;
  /** Номер документа с дефисами и адрес проверки (как у QR); `url: null` — адреса нет. */
  readonly verification?: { readonly number: string; readonly url: string | null };
}

interface OutgoingNotificationBase {
  readonly content: NotificationContent;
  /** Ленивая загрузка кадра: `null` — кадра нет, уходит текст. */
  readonly photo?: () => Promise<Uint8Array | null>;
  /** Ключ кадра (шаг 184): по нему сохранённое сообщение найдёт кадр после перезапуска. */
  readonly photoKey?: PassagePhotoKey;
  readonly document?: OutgoingDocument;
  /** Письмо особого вида (шаг 170); Telegram его не получает. */
  readonly mail?: MailLayout;
  /**
   * Письмо-сводка (шаг 190): id строк `notification_fold_items`, из которых оно
   * собрано. Строки привязываются к копии сообщения в БД, после перезапуска
   * таблица письма собирается из них заново.
   */
  readonly digestItemIds?: readonly string[];
  /**
   * Сводка «за время без связи» (шаг 218): ключ списка `notification_missed_events`.
   * В Telegram под сообщением — кнопка «Показать пропущенные», почта его не видит.
   */
  readonly missedBatchId?: string;
  readonly source: { readonly kind: DeliverySourceKind; readonly id?: string; readonly label: string };
  readonly createdAt: Date;
}

/**
 * Сообщение очереди: получателю из таблицы, (ответ бота) прямо в чат Telegram
 * или (письмо с кодом) прямо на адрес почты.
 */
export type OutgoingNotification = OutgoingNotificationBase &
  (
    | { readonly recipientId: string; readonly telegramChat?: undefined; readonly directEmail?: undefined }
    | { readonly recipientId?: undefined; readonly telegramChat: DirectTelegramChat; readonly directEmail?: undefined }
    | { readonly recipientId?: undefined; readonly telegramChat?: undefined; readonly directEmail: DirectEmail }
  );

export interface NotificationTransport {
  readonly channel: DeliveryChannel;
  /** Отправить одно сообщение; бросает `DeliveryError` с классом ошибки. */
  send(recipient: ActiveRecipient, message: OutgoingNotification): Promise<void>;
  /** Минимальный интервал между сообщениями одному получателю, мс. */
  pacing(recipient: ActiveRecipient): { spacingMs: number };
  /** Сколько сообщений канала одновременно в полёте всего. */
  readonly maxInFlight: number;
  /**
   * Лёгкая проверка, что канал отвечает (шаг 187), — без сообщения. Нет связи —
   * бросает `DeliveryError` (`channelUnavailable`); канал выключен — `rejected`.
   */
  probe(): Promise<void>;
  /**
   * Канал включён и настроен (шаг 188) — без запроса к БД и к серверу канала:
   * выключенный канал показывается как `off`, «Отправить сейчас» ему — 409.
   */
  isEnabled(): boolean;
}

/**
 * Класс ошибки доставки — транспорт переводит ответ своего канала, очередь
 * решает, что делать (шаг 162, п. 3):
 * - `rateLimited` — пауза получателя на `retryAfterMs`, потом то же сообщение;
 * - `temporary` — беда одного получателя: его отсрочка 2, 4, 8 … 30 мин, без
 *   предела срока (шаг 186, ADR-0035, п. 5–6);
 * - `recipientGone` — получатель → `status`, его очередь очищается;
 * - `recipientMoved` — адрес сменился (группа стала супергруппой), повтор сразу;
 * - `channelUnavailable` — нет связи с сервером канала: пауза всего канала
 *   1, 2, 4 … 30 мин с разбросом ±20 %, по её истечении — проверка связи
 *   (`probe`), а не сообщение (шаг 187);
 * - `rejected` — выбросить, код — в журнал.
 */
export type DeliveryErrorKind =
  | 'rateLimited'
  | 'temporary'
  | 'recipientGone'
  | 'recipientMoved'
  | 'channelUnavailable'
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

  static channelUnavailable(code: string): DeliveryError {
    return new DeliveryError('channelUnavailable', code);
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
