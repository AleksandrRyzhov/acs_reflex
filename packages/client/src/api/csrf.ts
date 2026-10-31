/**
 * CSRF-токен сессии — в памяти вкладки.
 *
 * Не в sessionStorage: тот в приватном режиме части браузеров закрыт, и
 * вкладка молча не могла сохранить ничего. Хранить через перезагрузку
 * незачем — страница при открытии всё равно спрашивает `/auth/me`
 * (useCurrentUser), а он отдаёт токен. В новую вкладку токен не попадает.
 *
 * `userId` — чей это токен: при отказе по токену клиент берёт свежий из
 * `/auth/me` и повторяет запрос (api/client.ts), но только если сессия того
 * же пользователя. Иначе действие со страницы одного оператора ушло бы от
 * имени другого, вошедшего в соседней вкладке (cookie у вкладок общая).
 *
 * sessionId сюда не попадает — он живёт только в httpOnly cookie
 * `Authorization`, недоступной для JS (см. AuthController).
 */
let current: { token: string; userId: string | null } | null = null;

export const csrfStorage = {
  get(): string | null {
    return current?.token ?? null;
  },

  /** Чей токен, если известно: после входа — `null`, пока не ответил `/auth/me`. */
  userId(): string | null {
    return current?.userId ?? null;
  },

  set(token: string, userId: string | null = null): void {
    current = { token, userId };
  },

  clear(): void {
    current = null;
  },
};
