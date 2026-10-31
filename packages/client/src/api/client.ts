import { type CurrentUser, UI_MESSAGES, type ErrorResponse, formatErrorMessage, isErrorResponse } from '@reflex/shared';
import { csrfStorage } from './csrf';

/**
 * Ошибка запроса к API.
 *
 * Несёт разобранный ответ сервера, поэтому в компоненте доступны
 * и готовый текст для нотификации, и params для ссылки на
 * конфликтующую запись, и fieldErrors для подсветки полей формы.
 */
export class ApiError extends Error {
  readonly response: ErrorResponse;
  readonly status: number;

  constructor(response: ErrorResponse, status: number) {
    super(response.message);
    this.name = 'ApiError';
    this.response = response;
    this.status = status;
  }

  get code(): ErrorResponse['code'] {
    return this.response.code;
  }

  get fieldErrors(): Record<string, string> | undefined {
    return this.response.fieldErrors;
  }

  get params(): ErrorResponse['params'] {
    return this.response.params;
  }

  /** Операцию можно повторить с подтверждением пользователя. */
  get confirmable(): boolean {
    return this.response.confirmable === true;
  }
}

export interface RequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  /** Параметры строки запроса; undefined-значения отбрасываются. */
  query?: Record<string, string | number | boolean | undefined>;
  /** `blob` — ответ-файл (снимок терминала, шаг 124); ошибка — всё равно JSON нашего формата. */
  responseType?: 'json' | 'blob';
  /**
   * Коды, чьё тело — ответ, а не ошибка: health отвечает 503 с тем же телом
   * состояния, когда сервер не работает (шаг 81).
   */
  answerStatuses?: readonly number[];
}

/**
 * Обёртка над fetch для запросов к API.
 *
 * Задачи:
 *  - единообразно разбирать контрактный формат ошибок;
 *  - отправлять cookie сессии (credentials: 'include');
 *  - не давать «сырым» ошибкам сети дойти до компонентов.
 *
 * Компоненты не вызывают её напрямую — только через TanStack Query.
 */
export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { responseType, ...rest } = options;
  const response = await send(path, rest);

  if (response.status === 204) {
    return undefined as T;
  }

  if (responseType === 'blob' && response.ok) {
    return (await response.blob()) as T;
  }

  return (await response.json().catch(() => undefined)) as T;
}

/** Ответ-файл вместе с заголовками: имя файла и номер документа приходят в них (шаг 144). */
export interface BlobResponse {
  blob: Blob;
  headers: Headers;
}

/**
 * Запрос, чей ответ — файл, который нужно сохранить под именем из
 * `Content-Disposition` (выгрузка PDF отчёта). CSRF и разбор ошибок — те же,
 * что у `apiRequest`: тело ошибки — JSON нашего формата.
 */
export async function apiRequestBlob(path: string, options: Omit<RequestOptions, 'responseType'> = {}): Promise<BlobResponse> {
  const response = await send(path, options);
  return { blob: await response.blob(), headers: response.headers };
}

/**
 * Потоковый ответ (видео домофона, шаг 177): тело читает вызывающий по
 * кускам. Отказ до начала потока — `ApiError` из JSON нашего формата, как у
 * остальных запросов.
 */
export async function apiStream(path: string, options: Omit<RequestOptions, 'responseType'> = {}): Promise<ReadableStream<Uint8Array>> {
  const response = await send(path, options);
  if (!response.body) throw new Error('Streaming response without body');
  return response.body;
}

/**
 * Общая часть запросов: cookie сессии, CSRF, тело; ответ не 2xx (и не из
 * `answerStatuses`) — `ApiError` из тела ошибки.
 *
 * Отказ по CSRF-токену (`auth.csrfTokenInvalid`) — повтор один раз со свежим
 * токеном из `/auth/me`: токена нет в памяти (вкладка перезагружена до ответа
 * `/auth/me`) или он от прежней сессии того же оператора. Повтор безопасен:
 * CsrfGuard отказывает до обработчика, запрос ничего не изменил.
 */
async function send(path: string, options: Omit<RequestOptions, 'responseType'>): Promise<Response> {
  try {
    return await sendOnce(path, options);
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== 'auth.csrfTokenInvalid') throw error;
    await refreshCsrfToken(error);
    return sendOnce(path, options);
  }
}

let refreshing: Promise<void> | null = null;

/**
 * Свежий токен сессии — один запрос `/auth/me` на все отказы, пришедшие
 * разом (несколько сохранений подряд). Сессия другого пользователя (вход в
 * соседней вкладке) — `auth.sessionChanged` без повтора; токен не меняется,
 * чтобы и следующие действия этой страницы не ушли от чужого имени.
 */
function refreshCsrfToken(rejection: ApiError): Promise<void> {
  refreshing ??= (async () => {
    const expectedUserId = csrfStorage.userId();
    const me = await sendOnce('/auth/me', {}).then((response) => response.json() as Promise<CurrentUser>);
    if (expectedUserId !== null && me.id !== expectedUserId) {
      throw new ApiError(
        { code: 'auth.sessionChanged', message: formatErrorMessage('auth.sessionChanged'), timestamp: new Date().toISOString() },
        rejection.status,
      );
    }
    csrfStorage.set(me.csrfToken, me.id);
  })().finally(() => {
    refreshing = null;
  });
  // Сессия кончилась — отказ `/auth/me` (`auth.sessionExpired`) точнее отказа
  // по токену; нет связи — тоже его. Остальное — исходный отказ.
  return refreshing.catch((error: unknown) => {
    throw error instanceof ApiError && (error.status === 401 || error.status === 0 || error.code === 'auth.sessionChanged')
      ? error
      : rejection;
  });
}

async function sendOnce(path: string, options: Omit<RequestOptions, 'responseType'>): Promise<Response> {
  const { body, query, headers, answerStatuses, ...rest } = options;

  const url = buildUrl(path, query);
  const method = (rest.method ?? 'GET').toUpperCase();
  const csrfToken = method !== 'GET' && method !== 'HEAD' ? csrfStorage.get() : null;
  // Файл (api.upload, шаг 68–69) уходит сырым телом со своим типом, не JSON и не FormData.
  const isFile = body instanceof Blob;

  const response = await fetch(url, {
    ...rest,
    // Cookie сессии HttpOnly — без этого сервер не узнает пользователя.
    credentials: 'include',
    headers: {
      ...(isFile ? { 'content-type': body.type } : body !== undefined ? { 'content-type': 'application/json' } : {}),
      // CsrfGuard проверяет заголовок только когда сессия уже есть
      // (см. CsrfGuard) — до логина токена ещё нет, и это ожидаемо.
      ...(csrfToken ? { 'x-csrf-token': csrfToken } : {}),
      ...headers,
    },
    ...(isFile ? { body } : body !== undefined ? { body: JSON.stringify(body) } : {}),
  }).catch((cause: unknown) => {
    // Запрос отменил сам вызывающий (снятие терминалом, шаг 219) — это не обрыв
    // связи: отмена уходит как есть, и вызывающий её узнаёт.
    if (rest.signal?.aborted) throw cause;
    // Сеть недоступна или сервер не отвечает: ответа нет вовсе,
    // поэтому собираем ошибку в том же формате сами.
    throw new ApiError(
      {
        code: 'common.internal',
        message: UI_MESSAGES.common.noConnection,
        timestamp: new Date().toISOString(),
      },
      0,
    );
  });

  if (response.ok || answerStatuses?.includes(response.status)) {
    return response;
  }

  const payload: unknown = await response.json().catch(() => undefined);
  throw new ApiError(
    isErrorResponse(payload)
      ? payload
      : {
          // Ответ не в нашем формате — например, ошибка nginx.
          // Текст берём из каталога ошибок, чтобы он совпадал
          // с тем, что вернул бы сервер для этого же кода.
          code: 'common.internal',
          message: formatErrorMessage('common.internal'),
          timestamp: new Date().toISOString(),
        },
    response.status,
  );
}

function buildUrl(path: string, query?: RequestOptions['query']): string {
  const base = path.startsWith('/api') ? path : `/api${path}`;
  if (!query) return base;

  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) search.set(key, String(value));
  }

  const queryString = search.toString();
  return queryString ? `${base}?${queryString}` : base;
}

/** Сокращения для частых методов. */
export const api = {
  get: <T>(path: string, options?: RequestOptions) =>
    apiRequest<T>(path, { ...options, method: 'GET' }),

  post: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    apiRequest<T>(path, { ...options, method: 'POST', body }),

  put: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    apiRequest<T>(path, { ...options, method: 'PUT', body }),

  patch: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    apiRequest<T>(path, { ...options, method: 'PATCH', body }),

  delete: <T>(path: string, options?: RequestOptions) =>
    apiRequest<T>(path, { ...options, method: 'DELETE' }),

  /**
   * Отправка файла: тело — сам файл, `content-type` — его тип. Не FormData:
   * сервер ждёт сырое тело (шаг 68). CSRF и разбор ошибок — общие, из apiRequest.
   */
  upload: <T>(path: string, file: Blob, options?: RequestOptions) =>
    apiRequest<T>(path, { method: 'PUT', ...options, body: file }),
};
