import { createRoute, lazyRouteComponent } from '@tanstack/react-router';
import { parseReportSearch, type ReportSearch } from '../components/reports/report-search';
import { rootRoute } from './root';

export const reportsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/reports',
  component: lazyRouteComponent(() => import('../pages/reports'), 'ReportsRouteComponent'),
});

/** Экран отчёта — общий для всех отчётов; параметры — в URL: ссылку можно переслать, «Назад» возвращает прежние. */
export const reportRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/reports/$reportType',
  validateSearch: (search): ReportSearch => parseReportSearch(search),
  component: lazyRouteComponent(() => import('../pages/report'), 'ReportRouteComponent'),
});
