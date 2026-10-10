import { createRouter } from '@tanstack/react-router';
import { accessEventsRoute } from './routes/access-events';
import { accessGroupsRoute } from './pages/access-groups';
import { activationRoute } from './routes/activation';
import { departmentsRoute } from './pages/departments';
import { deviceRoute } from './pages/device';
import { devicesRoute } from './pages/devices';
import { indexRoute } from './pages/index';
import { journalRoute } from './pages/journal';
import { journalFilterRoute } from './pages/journalFilter';
import { loginRoute } from './routes/login';
import { personaNewRoute, personaRoute } from './pages/persona';
import { personasRoute } from './pages/personas';
import { personasBulkRoute } from './pages/personasBulk';
import { personasDeletedRoute } from './pages/personasDeleted';
import { photoControlRoute } from './pages/photo-control';
import { positionsRoute } from './pages/positions';
import { remoteRoute } from './pages/remote';
import { rootRoute } from './routes/root';
import { scheduleEditRoute, scheduleNewRoute } from './pages/scheduleEditor';
import { schedulesRoute } from './pages/schedules';
import { sessionsRoute } from './pages/sessions';
import { territoriesRoute } from './pages/territories';
import { setupRoute } from './routes/setup';
import { usersRoute } from './pages/users';

const routeTree = rootRoute.addChildren([
  indexRoute,
  activationRoute,
  setupRoute,
  loginRoute,
  sessionsRoute,
  usersRoute,
  personasRoute,
  personasBulkRoute,
  personasDeletedRoute,
  personaNewRoute,
  personaRoute,
  journalRoute,
  journalFilterRoute,
  accessEventsRoute,
  photoControlRoute,
  remoteRoute,
  devicesRoute,
  deviceRoute,
  territoriesRoute,
  positionsRoute,
  departmentsRoute,
  schedulesRoute,
  scheduleNewRoute,
  scheduleEditRoute,
  accessGroupsRoute,
]);

export const router = createRouter({ routeTree });

// Типизация маршрутов: ссылки и параметры проверяются компилятором.
declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
