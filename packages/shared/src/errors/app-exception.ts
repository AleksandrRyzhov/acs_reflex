import {
  type ErrorCode,
  type ErrorParams,
  type ErrorStatusValue,
  errorStatus,
  formatErrorMessage,
  isConfirmable,
} from './codes';
import type { ErrorResponse } from './response';

export interface AppExceptionOptions {
  /** Ошибки по полям формы: имя поля → текст. */
  fieldErrors?: Record<string, string>;
  /** Исходная ошибка — попадёт в лог, но не в ответ клиенту. */
  cause?: unknown;
}

/**
 * Доменное исключение приложения.
 *
 * Единственный способ сообщить об ошибке из бизнес-логики.
 * Голый `throw new Error('текст')` запрещён: такой ошибке
 * неоткуда взять ни код, ни HTTP-статус, ни текст для пользователя.
 *
 * ```ts
 * throw new AppException('permission.notSubset', {
 *   permissions: 'personas.delete, users.create',
 * });
 * ```
 *
 * Класс живёт в shared (а не в server), чтобы каталог кодов и логика
 * формирования сообщения не разъехались между сервером и клиентом.
 * От HttpException из NestJS не наследуется намеренно — shared не должен
 * зависеть от серверного фреймворка. Преобразование в HTTP-ответ
 * выполняет глобальный фильтр исключений.
 */
export class AppException extends Error {
  readonly code: ErrorCode;
  readonly status: ErrorStatusValue;
  readonly params?: ErrorParams;
  readonly fieldErrors?: Record<string, string>;
  readonly confirmable: boolean;

  constructor(code: ErrorCode, params?: ErrorParams, options?: AppExceptionOptions) {
    super(formatErrorMessage(code, params));

    this.name = 'AppException';
    this.code = code;
    this.status = errorStatus(code);
    this.params = params;
    this.fieldErrors = options?.fieldErrors;
    this.confirmable = isConfirmable(code);

    if (options?.cause !== undefined) {
      this.cause = options.cause;
    }
  }

  /** Собирает тело ответа для клиента. */
  toResponse(path?: string): ErrorResponse {
    const response: ErrorResponse = {
      code: this.code,
      message: this.message,
      timestamp: new Date().toISOString(),
    };

    if (this.params) response.params = this.params;
    if (this.fieldErrors) response.fieldErrors = this.fieldErrors;
    if (this.confirmable) response.confirmable = true;
    if (path) response.path = path;

    return response;
  }
}

/** Сужающая проверка типа. */
export function isAppException(value: unknown): value is AppException {
  return value instanceof AppException;
}
