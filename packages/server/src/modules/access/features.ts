import type { Features } from '@reflex/shared';
import type { AppConfigService } from '../../config/app-config.service';

/**
 * Включённые функции сервера (ADR-0052) — из `.env`, до перезапуска. Одно место
 * перевода переменных в `Features`: его читают `AccessGuard` (`@RequireFeature`) и
 * `/auth/me` (`CurrentUser.features` и фильтр прав).
 */
export function serverFeatures(config: Pick<AppConfigService, 'intercomEnabled'>): Features {
  return { intercom: config.intercomEnabled };
}
