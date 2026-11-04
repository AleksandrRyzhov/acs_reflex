import { createRouter } from '@tanstack/react-router';
import { NotFoundPage } from './components/common/NotFoundPage';
import { RouteError } from './components/common/RouteError';
import { accessEventsRoute } from './routes/access-events';
import { accessGroupsRoute } from './routes/access-groups';
import { activationRoute } from './routes/activation';
import { departmentsRoute } from './routes/departments';
import { deviceRoute } from './routes/device';
import { devicesRoute } from './routes/devices';
import { indexRoute } from './routes/index';
import { intercomNumbersRoute } from './routes/intercom-numbers';
import { journalRoute } from './routes/journal';
import { journalFilterRoute } from './routes/journalFilter';
import { loginRoute } from './routes/login';
import { notificationsRoute } from './routes/notifications';
import { personaNewRoute, personaRoute } from './routes/persona';
import { personasRoute } from './routes/personas';
import { personasBulkRoute } from './routes/personasBulk';
import { personasDeletedRoute } from './routes/personasDeleted';
import { photoControlRoute } from './routes/photo-control';
import { positionsRoute } from './routes/positions';
import { presenceRoute } from './routes/presence';
import { remoteRoute } from './routes/remote';
import { reportRoute, reportsRoute } from './routes/reports';
import { rootRoute } from './routes/root';
import { scheduleEditRoute, scheduleNewRoute } from './routes/scheduleEditor';
import { schedulesRoute } from './routes/schedules';
import { sessionsRoute } from './routes/sessions';
import { territoriesRoute } from './routes/territories';
import { setupRoute } from './routes/setup';
import { systemRoute } from './routes/system';
import { usersRoute } from './routes/users';
import { verifyDocumentRoute, verifyRoute } from './routes/verify';
import { workScheduleEditRoute, workScheduleNewRoute, workTimeRoute } from './routes/work-time';

const routeTree = rootRoute.addChildren([
  indexRoute,
  activationRoute,
  setupRoute,
  loginRoute,
  verifyRoute,
  verifyDocumentRoute,
  sessionsRoute,
  usersRoute,
  personasRoute,
  personasBulkRoute,
  personasDeletedRoute,
  personaNewRoute,
  personaRoute,
  journalRoute,
  journalFilterRoute,
  reportsRoute,
  reportRoute,
  accessEventsRoute,
  photoControlRoute,
  presenceRoute,
  remoteRoute,
  devicesRoute,
  deviceRoute,
  intercomNumbersRoute,
  territoriesRoute,
  positionsRoute,
  departmentsRoute,
  schedulesRoute,
  scheduleNewRoute,
  scheduleEditRoute,
  accessGroupsRoute,
  workTimeRoute,
  workScheduleNewRoute,
  workScheduleEditRoute,
  notificationsRoute,
  systemRoute,
]);

export const router = createRouter({
  routeTree,
  // Несуществующий адрес и сбой экрана — по-русски и внутри каркаса (аудит 2026-10).
  defaultNotFoundComponent: NotFoundPage,
  defaultErrorComponent: RouteError,
});

// Типизация маршрутов: ссылки и параметры проверяются компилятором.
declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
