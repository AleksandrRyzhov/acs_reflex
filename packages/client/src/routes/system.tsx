import { createRoute, lazyRouteComponent } from '@tanstack/react-router';
import { z } from 'zod';
import { rootRoute } from './root';

/** Открытая вкладка — в URL: ссылка ведёт сразу на мониторинг или хранение, «назад» в браузере работает. */
const systemSearchSchema = z.object({
  tab: z.enum(['monitoring', 'storage']).optional().catch(undefined),
});

export type SystemSearch = z.infer<typeof systemSearchSchema>;

export const systemRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/system',
  validateSearch: (search): SystemSearch => systemSearchSchema.parse(search),
  component: lazyRouteComponent(() => import('../pages/system'), 'SystemRouteComponent'),
});
