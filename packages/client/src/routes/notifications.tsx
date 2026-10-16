import { createRoute, lazyRouteComponent } from '@tanstack/react-router';
import { z } from 'zod';
import { rootRoute } from './root';

/**
 * Вкладки раздела «Рассылки» (шаги 161, 165, 167, 171). Вкладка не задана —
 * выбирает экран: ни бот, ни почта не настроены → «Бот», иначе «Правила».
 */
export const NOTIFICATION_TABS = ['rules', 'deliveries', 'recipients', 'log', 'bot', 'mail'] as const;
export type NotificationTab = (typeof NOTIFICATION_TABS)[number];

const notificationsSearchSchema = z.object({
  tab: z.enum(NOTIFICATION_TABS).optional().catch(undefined),
  // Ссылка из журнала отправки (шаг 167): открыть шторку правила или рассылки с этим id.
  open: z.string().optional().catch(undefined),
});

export type NotificationsSearch = z.infer<typeof notificationsSearchSchema>;

export const notificationsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/notifications',
  validateSearch: (search): NotificationsSearch => notificationsSearchSchema.parse(search),
  component: lazyRouteComponent(() => import('../pages/notifications'), 'NotificationsRouteComponent'),
});
