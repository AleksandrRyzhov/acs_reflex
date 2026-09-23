import { createRouter } from '@tanstack/react-router';
import { activationRoute } from './routes/activation';
import { departmentsRoute } from './routes/departments';
import { devicesRoute } from './routes/devices';
import { indexRoute } from './routes/index';
import { journalRoute } from './routes/journal';
import { loginRoute } from './routes/login';
import { positionsRoute } from './routes/positions';
import { rootRoute } from './routes/root';
import { sessionsRoute } from './routes/sessions';
import { setupRoute } from './routes/setup';
import { usersRoute } from './routes/users';

const routeTree = rootRoute.addChildren([
  indexRoute,
  activationRoute,
  setupRoute,
  loginRoute,
  sessionsRoute,
  usersRoute,
  journalRoute,
  devicesRoute,
  positionsRoute,
  departmentsRoute,
]);

export const router = createRouter({ routeTree });

// Типизация маршрутов: ссылки и параметры проверяются компилятором.
declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
