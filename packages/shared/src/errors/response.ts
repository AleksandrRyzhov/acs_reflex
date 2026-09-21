import type { ErrorCode, ErrorParams } from './codes';

/**
 * Единый формат ответа об ошибке.
 *
 * Один и тот же объект получает и браузер (показывает `message`
 * в нотификации, по `params` строит ссылку на конфликтующую запись),
 * и внешний API-клиент (реагирует на `code`).
 *
 * В духе RFC 9457, но без `type`/`instance`: URI типов ошибок
 * здесь не нужны, роль стабильного идентификатора играет `code`.
 */
export interface ErrorResponse {
  /** Машиночитаемый код из ERROR_CATALOG. Стабилен между версиями. */
  code: ErrorCode;

  /** Готовый текст на русском. Клиенту не нужно собирать его самому. */
  message: string;

  /**
   * Значения из шаблона плюс идентификаторы для ссылок.
   * Например: { cardNo: '0012345678', fio: 'Иванов И.И.', personaId: 'uuid' }
   */
  params?: ErrorParams;

  /**
   * Ошибки по конкретным полям формы: имя поля → текст.
   * Клиент подсвечивает соответствующие поля.
   */
  fieldErrors?: Record<string, string>;

  /**
   * Операцию можно повторить с флагом подтверждения.
   * UI показывает диалог «Всё равно продолжить?».
   */
  confirmable?: boolean;

  /** Время возникновения, ISO 8601. Для сопоставления с логами. */
  timestamp: string;

  /** Путь запроса — облегчает диагностику при обращении в поддержку. */
  path?: string;
}

/** Проверка, что произвольный ответ — это ошибка в нашем формате. */
export function isErrorResponse(value: unknown): value is ErrorResponse {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return typeof candidate.code === 'string' && typeof candidate.message === 'string';
}
