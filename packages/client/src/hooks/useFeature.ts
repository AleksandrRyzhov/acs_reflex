import type { FeatureName, Features } from '@reflex/shared';
import { NO_FEATURES } from '../lib/features';
import { useCurrentUser } from './useCurrentUser';

/**
 * Функции, включённые на сервере (ADR-0052): `CurrentUser.features` из /auth/me.
 * Единственный путь компонента к ним — сам `features` компоненты не читают.
 *
 * Пока ответа нет — всё выключено, как и права в `usePermissions`: элемент,
 * появившийся с задержкой, лучше элемента, который мелькнул и пропал, и
 * выключенная функция не успевает послать ни одного запроса.
 */
export function useFeatures(): Features {
  const { data, isPending } = useCurrentUser();
  if (isPending || !data) return NO_FEATURES;
  return data.features;
}

/** Включена ли функция — элемент скрываемой функции показывается только под этой проверкой. */
export function useFeature(feature: FeatureName): boolean {
  return useFeatures()[feature];
}
