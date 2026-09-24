import { z } from 'zod';

/**
 * Схема переменных окружения.
 *
 * Приложение падает при старте, если конфигурация некорректна.
 * Это намеренно: лучше не подняться сразу, чем через час работы
 * упереться в отсутствующий секрет посреди рабочего дня на проходной.
 */
export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

  PORT: z.coerce.number().int().min(1).max(65535).default(3000),

  DATABASE_URL: z
    .string()
    .min(1, 'DATABASE_URL обязателен')
    .refine((url) => url.startsWith('postgresql://') || url.startsWith('postgres://'), {
      message: 'DATABASE_URL должен начинаться с postgresql://',
    }),

  /**
   * Публичный ключ Ed25519 для проверки лицензий (base64).
   * На шаге 11+ станет обязательным; сейчас допускается пустым,
   * чтобы сервер поднимался до реализации лицензирования.
   */
  LICENSE_PUBLIC_KEY: z.string().default(''),

  /**
   * Путь к файлу с подменой HWID для разработки.
   * В production игнорируется: отпечаток всегда читается с железа.
   */
  DEV_HWID_FILE: z.string().optional(),

  /**
   * Список разрешённых Origin через запятую — CsrfGuard сверяет с ним
   * заголовок Origin изменяющих запросов.
   */
  ALLOWED_ORIGINS: z
    .string()
    .default('http://localhost:5173,http://localhost:3000')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter((origin) => origin.length > 0),
    ),

  /**
   * Срок хранения партиций `events` в днях — старше удаляются ротацией
   * (шаг 42, DROP PARTITION). 365 по умолчанию: журнал доступа СКУД —
   * это, как правило, требование безопасности хранить не менее года;
   * ужесточать или ослаблять — решение конкретного объекта, поэтому
   * значение вынесено в конфиг, а не зашито в код.
   */
  EVENTS_RETENTION_DAYS: z.coerce.number().int().min(1).default(365),

  /**
   * Мастер-ключ пин-кодов: base64 от 32 случайных байт. Из него выводятся ключ
   * шифрования, ключ HMAC и отпечаток (ADR-0009). Свой на каждом устройстве и
   * входит в бэкап: без него сохранённые пин-коды не расшифровать.
   */
  PIN_MASTER_KEY: z
    .string({ error: 'PIN_MASTER_KEY обязателен: base64 от 32 случайных байт (openssl rand -base64 32)' })
    .refine(isBase64Of32Bytes, {
      message: 'PIN_MASTER_KEY: base64 от 32 случайных байт (openssl rand -base64 32)',
    }),

  /**
   * Каталог фото сотрудников (ADR-0010). Относительный путь считается от
   * текущего каталога процесса и приводится к абсолютному в AppConfigService.
   */
  PHOTO_STORAGE_DIR: z.string().trim().min(1).default('data/photos'),

  /**
   * Префикс внутреннего location nginx, например `/_photos/`. Задан — сервер
   * отвечает `X-Accel-Redirect`, и файл отдаёт nginx. Пуст — сервер отдаёт
   * файл сам (режим разработки).
   */
  PHOTO_X_ACCEL_PREFIX: z.string().trim().default(''),
});

/**
 * Строка — каноничный base64 ровно 32 байт. Обратное кодирование обязательно:
 * `Buffer.from(value, 'base64')` молча выбрасывает посторонние символы, и
 * «ключ» с опечаткой дал бы 32 байта, но другие.
 */
function isBase64Of32Bytes(value: string): boolean {
  const bytes = Buffer.from(value, 'base64');
  return bytes.length === 32 && bytes.toString('base64') === value;
}

export type Env = z.infer<typeof envSchema>;

/**
 * Разбирает и проверяет переменные окружения.
 *
 * Сообщение об ошибке перечисляет все проблемы сразу — чинить
 * конфигурацию по одной переменной за запуск неудобно.
 */
export function parseEnv(source: Record<string, unknown> = process.env): Env {
  const result = envSchema.safeParse(source);

  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  ${issue.path.join('.') || '(корень)'}: ${issue.message}`)
      .join('\n');

    throw new Error(`Некорректная конфигурация окружения:\n${problems}\n\nПроверьте файл .env (образец — .env.example)`);
  }

  return result.data;
}
