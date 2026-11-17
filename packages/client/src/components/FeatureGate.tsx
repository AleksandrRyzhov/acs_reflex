import type { ReactNode } from 'react';
import type { FeatureName } from '@reflex/shared';
import { useFeature } from '../hooks/useFeature';

export interface FeatureGateProps {
  feature: FeatureName;
  children: ReactNode;
  /** Что показать, если функция выключена. По умолчанию — ничего. */
  fallback?: ReactNode;
}

/**
 * Монтирует содержимое, только если функция включена на сервере (ADR-0052).
 * Выключена — дети не монтируются вовсе: ни их запросов, ни подписок. Как и
 * `PermissionGate`, это UX: маршруты выключенной функции закрывает сервер.
 */
export function FeatureGate({ feature, children, fallback = null }: FeatureGateProps) {
  return useFeature(feature) ? <>{children}</> : <>{fallback}</>;
}
