import { createRoute, lazyRouteComponent } from '@tanstack/react-router';
import { z } from 'zod';
import { rootRoute } from './root';

/**
 * Вкладки раздела «Рассылки» (шаг 161). «Правила», «Отчёты по расписанию» и
 * «Журнал отправки» появятся в шагах 165 и 167 — пока только эти две. Вкладка
 * не задана — выбирает экран: бот не настроен → «Бот», иначе «Получатели».
 */
export const NOTIFICATION_TABS = ['recipients', 'bot'] as const;
export type NotificationTab = (typeof NOTIFICATION_TABS)[number];

const notificationsSearchSchema = z.object({
  tab: z.enum(NOTIFICATION_TABS).optional().catch(undefined),
});

export type NotificationsSearch = z.infer<typeof notificationsSearchSchema>;

export const notificationsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/notifications',
  validateSearch: (search): NotificationsSearch => notificationsSearchSchema.parse(search),
  component: lazyRouteComponent(() => import('../pages/notifications'), 'NotificationsRouteComponent'),
});
