import { useQuery } from '@tanstack/react-query';
import { authApi } from '../api/auth';
import { ApiError } from '../api/client';
import { csrfStorage } from '../api/csrf';
import { queryKeys } from '../lib/query-keys';

export const CURRENT_USER_KEY = queryKeys.currentUser;

/**
 * Текущий пользователь по мнению сервера.
 *
 * Источник истины о состоянии сессии — не sessionStorage: сервер
 * узнаёт об истечении и принудительном отзыве сессии, клиентское
 * хранилище нет.
 *
 * `enabled` — запрос имеет смысл только когда система активирована
 * (stage === 'ready'): до этого /auth/me закрыт ActivationGuard и
 * ответил бы 403 license.notActivated, а не 401 «нет сессии».
 */
export function useCurrentUser(enabled = true) {
  return useQuery({
    queryKey: CURRENT_USER_KEY,
    queryFn: async () => {
      const me = await authApi.me();
      // Вкладка, открытая после входа (или браузер после перезапуска), имеет
      // cookie сессии, но пустой sessionStorage: без токена из /auth/me она
      // не смогла бы ничего сохранить.
      csrfStorage.set(me.csrfToken);
      return me;
    },
    enabled,
    staleTime: 5 * 60 * 1000,
    retry: false,
    // 401 здесь — обычное состояние «не вошёл», а не сбой: без сессии
    // запрос будет падать всегда, до логина.
    throwOnError: (error) => !(error instanceof ApiError && error.status === 401),
  });
}
