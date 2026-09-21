const CSRF_STORAGE_KEY = 'csrfToken';

/**
 * Хранилище CSRF-токена.
 *
 * sessionStorage, а не localStorage: токен привязан к сессии в cookie
 * (которая тоже не переживает закрытие браузера при выходе) и не должен
 * молча просачиваться в новую вкладку с чужой сессией.
 *
 * sessionId в это хранилище не попадает — он живёт только в httpOnly
 * cookie `Authorization`, недоступной для JS (см. AuthController).
 */
export const csrfStorage = {
  get(): string | null {
    try {
      return sessionStorage.getItem(CSRF_STORAGE_KEY);
    } catch {
      // Приватный режим браузера может блокировать sessionStorage —
      // без токена CsrfGuard просто отклонит следующий запрос.
      return null;
    }
  },

  set(token: string): void {
    try {
      sessionStorage.setItem(CSRF_STORAGE_KEY, token);
    } catch {
      // См. get(): деградация без токена лучше, чем падение страницы.
    }
  },

  clear(): void {
    try {
      sessionStorage.removeItem(CSRF_STORAGE_KEY);
    } catch {
      // См. get().
    }
  },
};
