import { entityIdSchema } from '@reflex/shared';
import { createRoute, redirect } from '@tanstack/react-router';
import { z } from 'zod';
import { rootRoute } from './root';

/** Параметры прежнего журнала проходов (шаг 105): ссылки из карточек и закладки. */
const legacySearchSchema = z.object({
  persona: entityIdSchema.optional().catch(undefined),
  device: entityIdSchema.optional().catch(undefined),
});

/**
 * Журнал проходов стал частью единого журнала (ADR-0023). Старый адрес не
 * ломается: он открывает журнал на проходах с тем же сотрудником или
 * устройством.
 */
export const accessEventsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/access-events',
  validateSearch: (search) => legacySearchSchema.parse(search),
  beforeLoad: ({ search }) => {
    throw redirect({ to: '/journal', search: { src: 'access', persona: search.persona, device: search.device }, replace: true });
  },
});
