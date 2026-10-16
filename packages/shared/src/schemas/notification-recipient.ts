import { z } from 'zod';
import { entityIdSchema } from './common';
import { mailAddressSchema } from './mail';

/**
 * Каналы получателя (ADR-0034, п. 1): правила и рассылки ссылаются на
 * получателя, не зная канала.
 */
export const NOTIFICATION_CHANNELS = ['telegram', 'email'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

/**
 * Статусы получателя (этап 5, «Модель данных»):
 * - `unlinked` — нужна ссылка;
 * - `pendingLink` — ссылка выдана, чат ещё не пришёл;
 * - `pendingConfirm` — чат прислал код и ждёт администратора;
 * - `pendingCode` — почта: письмо с кодом отправлено, код ещё не введён (шаг 170);
 * - `active` — рассылка идёт;
 * - `blocked` — бот заблокирован пользователем; почта — адреса нет на сервере;
 * - `left` — бота исключили из группы или пришла команда `/stop`.
 */
export const NOTIFICATION_RECIPIENT_STATUSES = [
  'unlinked',
  'pendingLink',
  'pendingConfirm',
  'pendingCode',
  'active',
  'blocked',
  'left',
] as const;
export type NotificationRecipientStatus = (typeof NOTIFICATION_RECIPIENT_STATUSES)[number];

/** Вид чата Telegram: личный или группа (супергруппа — тоже группа). */
export const TELEGRAM_CHAT_KINDS = ['private', 'group'] as const;
export type TelegramChatKind = (typeof TELEGRAM_CHAT_KINDS)[number];

const recipientNameSchema = z.string().trim().min(1, 'Укажите имя получателя').max(100, 'Не длиннее 100 символов');

/**
 * Оператор системы, если получатель — он (ADR-0032, п. 3): для удобства, права
 * это не меняет. Изменение — полная замена (PUT): не передан — не отмечен.
 */
const recipientUserSchema = entityIdSchema.nullable().optional();

/** `PUT /notification-recipients/:id` — общее для любого канала. */
export const saveNotificationRecipientSchema = z.object({
  name: recipientNameSchema,
  userId: recipientUserSchema,
});
export type SaveNotificationRecipientDto = z.infer<typeof saveNotificationRecipientSchema>;

/** `POST /notification-recipients/telegram` (шаг 160). */
export const createTelegramRecipientSchema = z.object({
  name: recipientNameSchema,
  kind: z.enum(TELEGRAM_CHAT_KINDS, 'Выберите: личный чат или группа'),
  userId: recipientUserSchema,
});
export type CreateTelegramRecipientDto = z.infer<typeof createTelegramRecipientSchema>;

/** Код подтверждения адреса (шаг 170, ADR-0034 п. 5): 6 цифр, срок и число попыток. */
export const EMAIL_CODE_LENGTH = 6;
export const EMAIL_CODE_TTL_MINUTES = 30;
export const EMAIL_CODE_MAX_ATTEMPTS = 5;

/** `POST /notification-recipients/email` (шаг 170): письмо с кодом уходит сразу. */
export const createEmailRecipientSchema = z.object({
  name: recipientNameSchema,
  email: mailAddressSchema,
  userId: recipientUserSchema,
});
export type CreateEmailRecipientDto = z.infer<typeof createEmailRecipientSchema>;

/** `PUT /notification-recipients/:id/email`: новый адрес — снова код. */
export const changeRecipientEmailSchema = z.object({ email: mailAddressSchema });
export type ChangeRecipientEmailDto = z.infer<typeof changeRecipientEmailSchema>;

/** `POST /notification-recipients/:id/email-verify`: пробелы («123 456») допускаются. */
export const verifyRecipientEmailSchema = z.object({
  code: z
    .string()
    .transform((code) => code.replace(/\s/g, ''))
    .pipe(z.string().regex(/^\d{6}$/, 'Код — 6 цифр из письма')),
});
export type VerifyRecipientEmailDto = z.infer<typeof verifyRecipientEmailSchema>;

/**
 * Получатель в списке. Ни кода подключения, ни его хэша, ни id чата — клиенту
 * они не нужны и наружу не выходят.
 */
export interface NotificationRecipientItem {
  id: string;
  name: string;
  channel: NotificationChannel;
  status: NotificationRecipientStatus;
  /** Telegram: вид чата. */
  telegramKind: TelegramChatKind | null;
  /** Название группы или имя человека из Telegram. */
  telegramTitle: string | null;
  /** @username из Telegram без «@». */
  telegramUsername: string | null;
  /** Когда чат прислал код, ISO. */
  linkedAt: string | null;
  confirmedAt: string | null;
  /**
   * Срок ссылки (`pendingLink`) или кода из письма (`pendingCode`), ISO.
   * Истёкший срок — нужна новая ссылка или новый код.
   */
  codeExpiresAt: string | null;
  /** Почта: адрес (администратору он нужен). Код и его хэш наружу не выходят. */
  email: string | null;
  /** Почта, `pendingCode`: сколько ещё можно ввести код; `0` — нужен новый. */
  codeAttemptsLeft: number | null;
  /** Оператор системы, если получатель — он. */
  userId: string | null;
  userName: string | null;
  /** В скольких правилах событий получатель (шаг 163). */
  ruleCount: number;
  /** В скольких рассылках отчётов (шаг 166). */
  deliveryCount: number;
  createdAt: string;
  updatedAt: string;
}

/** Одноразовая ссылка подключения Telegram — отдаётся только при выпуске. */
export interface TelegramLinkView {
  /** `https://t.me/<бот>?start=<код>` или `?startgroup=<код>`. */
  url: string;
  expiresAt: string;
}

/** Ответ создания получателя Telegram и перевыпуска ссылки. */
export interface TelegramRecipientLinkResponse {
  recipient: NotificationRecipientItem;
  link: TelegramLinkView;
}
