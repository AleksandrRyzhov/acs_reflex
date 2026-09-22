import type { ActivationStatus } from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/client';
import { queryKeys } from '../lib/query-keys';

export const ACTIVATION_STATUS_KEY = queryKeys.activationStatus;

/**
 * Состояние активации системы.
 *
 * Запрашивается до всего остального: от него зависит, показывать
 * страницу активации или обычный интерфейс.
 */
export function useActivationStatus() {
  return useQuery({
    queryKey: ACTIVATION_STATUS_KEY,
    queryFn: () => api.get<ActivationStatus>('/activation/status'),
    // Состояние меняется только при активации, которая сама
    // инвалидирует запрос. Перезапрашивать незачем.
    staleTime: Number.POSITIVE_INFINITY,
    retry: 1,
  });
}
