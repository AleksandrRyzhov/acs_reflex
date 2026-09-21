import { MutationCache, QueryClient } from '@tanstack/react-query';
import { ApiError } from '../api/client';
import { notify } from './notify';

/**
 * Настройка кэша серверного состояния.
 *
 * Данные обновляются по SSE (шаг 41), поэтому периодический опрос
 * и перезапрос при фокусе окна отключены: они создавали бы лишнюю
 * нагрузку на сервер, который работает на Orange Pi.
 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Актуальность обеспечивает SSE, а не таймер.
        staleTime: 5 * 60 * 1000,
        refetchOnWindowFocus: false,
        refetchOnReconnect: true,
        retry: (failureCount, error) => {
          // Повторять запрос при 4xx бессмысленно: ни отсутствие прав,
          // ни ошибка валидации сами не исправятся.
          if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
            return false;
          }
          return failureCount < 2;
        },
      },
      mutations: {
        retry: false,
      },
    },
    // Ошибки мутаций показываются единообразно, чтобы в каждом
    // компоненте не повторялся один и тот же onError.
    mutationCache: new MutationCache({
      onError: (error, _variables, _context, mutation) => {
        // Компонент может взять обработку на себя — например, чтобы
        // показать диалог подтверждения вместо нотификации.
        if (mutation.options.onError) return;
        notify.error(error);
      },
    }),
  });
}
