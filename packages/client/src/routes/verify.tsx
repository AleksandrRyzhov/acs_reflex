import { createRoute, lazyRouteComponent } from '@tanstack/react-router';
import { rootRoute } from './root';

/*
 * Проверка документа (шаг 144) — без входа в систему: по QR-коду с бланка
 * или по номеру. Лениво: страница редкая, а открывают её без каркаса.
 */
export const verifyRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/verify',
  component: lazyRouteComponent(() => import('../pages/verify'), 'VerifyRouteComponent'),
});

export const verifyDocumentRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/verify/$documentNumber',
  component: lazyRouteComponent(() => import('../pages/verify'), 'VerifyDocumentRouteComponent'),
});
