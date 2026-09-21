import { createRouter } from '@tanstack/react-router';
import { activationRoute } from './routes/activation';
import { indexRoute } from './routes/index';
import { rootRoute } from './routes/root';

const routeTree = rootRoute.addChildren([indexRoute, activationRoute]);

export const router = createRouter({ routeTree });

// Типизация маршрутов: ссылки и параметры проверяются компилятором.
declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
