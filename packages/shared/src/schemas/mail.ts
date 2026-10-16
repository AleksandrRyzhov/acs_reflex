import { z } from 'zod';

/**
 * Защита соединения с SMTP-сервером (ADR-0034, п. 4):
 * - `tls` — TLS сразу (порт 465);
 * - `starttls` — обычное соединение, обязательно переходящее в TLS (порт 587);
 * - `none` — без шифрования: только для сервера в частной сети или на этом
 *   компьютере (корпоративный релей), иначе пароль уйдёт открытым текстом.
 */
export const MAIL_SECURITY_MODES = ['tls', 'starttls', 'none'] as const;
export type MailSecurity = (typeof MAIL_SECURITY_MODES)[number];

/** Подпись отправителя по умолчанию. */
export const DEFAULT_MAIL_FROM_NAME = 'СКУД «Рефлекс»';
/** Писем в час по умолчанию — ниже лимитов бесплатных ящиков Яндекса и Mail.ru. */
export const DEFAULT_MAIL_MAX_PER_HOUR = 100;

/** E-mail: одна «@» и точка в домене — без претензий на RFC 5322, только от опечаток. */
export const mailAddressSchema = z
  .string()
  .trim()
  .min(1, 'Укажите адрес')
  .max(254, 'Не длиннее 254 символов')
  .regex(/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/, 'Некорректный e-mail');

/** Имя узла или IP-адрес без схемы и порта. */
const MAIL_HOST_PATTERN = /^(\[[0-9a-f:.]+\]|[0-9a-z]([0-9a-z.:-]*[0-9a-z])?)$/i;

/**
 * `PUT /mail/settings` (шаг 169). Пароль — только если меняется: сохранённый
 * клиенту не отдаётся, и форма приходит с пустым полем. Логин пустой — вход на
 * SMTP без пароля (релей в сети организации), сохранённый пароль удаляется.
 */
export const saveMailSettingsSchema = z.object({
  host: z
    .string()
    .trim()
    .min(1, 'Укажите адрес почтового сервера')
    .max(253, 'Не длиннее 253 символов')
    .regex(MAIL_HOST_PATTERN, 'Адрес сервера — имя или IP без http:// и порта, например smtp.yandex.ru'),
  port: z.number().int('Порт — целое число').min(1, 'Порт — от 1 до 65535').max(65535, 'Порт — от 1 до 65535'),
  security: z.enum(MAIL_SECURITY_MODES),
  allowSelfSigned: z.boolean(),
  username: z
    .string()
    .trim()
    .max(254, 'Не длиннее 254 символов')
    .nullish()
    .transform((value) => value || null),
  password: z.string().min(1, 'Укажите пароль').max(512, 'Не длиннее 512 символов').optional(),
  fromAddress: mailAddressSchema,
  fromName: z
    .string()
    .trim()
    .min(1, 'Укажите имя отправителя')
    .max(100, 'Не длиннее 100 символов')
    // Перевод строки в имени — это подложенный заголовок письма.
    .regex(/^[^\r\n]*$/, 'Имя отправителя — одной строкой')
    .default(DEFAULT_MAIL_FROM_NAME),
  maxPerHour: z
    .number()
    .int('Целое число')
    .min(1, 'От 1 до 3600 писем в час')
    .max(3600, 'От 1 до 3600 писем в час')
    .default(DEFAULT_MAIL_MAX_PER_HOUR),
  enabled: z.boolean(),
});

export type SaveMailSettingsInput = z.input<typeof saveMailSettingsSchema>;
export type SaveMailSettingsDto = z.infer<typeof saveMailSettingsSchema>;

/** `POST /mail/settings/test`: проверочное письмо на любой адрес. */
export const sendTestMailSchema = z.object({ to: mailAddressSchema });
export type SendTestMailDto = z.infer<typeof sendTestMailSchema>;

/**
 * Состояние почты — как у бота (`TelegramBotStatus`):
 * - `off` — настроек нет или почта выключена;
 * - `ok` — последняя проверка или отправка удалась (или с запуска их не было);
 * - `error` — последняя не удалась, код — в `lastErrorCode`;
 * - `keyMismatch` — пароль зашифрован другим PIN_MASTER_KEY: его нужно ввести заново.
 */
export const MAIL_STATUSES = ['off', 'ok', 'error', 'keyMismatch'] as const;
export type MailStatus = (typeof MAIL_STATUSES)[number];

/**
 * Код последней ошибки SMTP: код ответа сервера (`535` — вход не принят, `550` —
 * адреса нет) или вид сбоя без ответа: нет связи, таймаут, сертификат не принят.
 */
export type MailErrorCode = number | 'network' | 'timeout' | 'certificate';

/** `GET /mail/settings`. Всё, кроме пароля; `configured: false` — настроек ещё нет, поля — по умолчанию. */
export interface MailSettingsView {
  configured: boolean;
  enabled: boolean;
  host: string | null;
  port: number;
  security: MailSecurity;
  allowSelfSigned: boolean;
  username: string | null;
  /** Пароль сохранён (сам пароль не отдаётся). */
  passwordSet: boolean;
  fromAddress: string | null;
  fromName: string;
  maxPerHour: number;
  status: MailStatus;
  lastErrorCode: MailErrorCode | null;
  /** Последняя удачная проверка или отправка с запуска сервера, ISO. */
  lastOkAt: string | null;
}
