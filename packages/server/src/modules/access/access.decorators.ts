import { SetMetadata } from '@nestjs/common';
import type { FeatureName } from '@reflex/shared';

export const ACCESS_PUBLIC = 'access:public';
export const ACCESS_SESSION_ONLY = 'access:sessionOnly';

/**
 * Маршрут без сессии: вход, health, активация. Лицензию это не отменяет —
 * до активации маршрут открывает только `@AllowWithoutLicense()`.
 *
 * Список таких маршрутов закрытый и проверяется матричным тестом
 * (access.matrix.e2e.spec.ts): новый `@Public()` — осознанное решение, которое
 * видно в ревью.
 */
export const Public = () => SetMetadata(ACCESS_PUBLIC, true);

/**
 * Маршрут для любого вошедшего оператора, без отдельного права: свои сессии,
 * выход, общий поток SSE (он фильтрует события по правам сам, внутри). CSRF на
 * изменяющих запросах проверяется как обычно.
 */
export const SessionOnly = () => SetMetadata(ACCESS_SESSION_ONLY, true);

export const ACCESS_FEATURE = 'access:feature';

/**
 * Маршрут выключаемой функции (ADR-0052): функция выключена в `.env` — ответ 404
 * `feature.disabled`, как будто маршрута нет. Проверяется после сессии и CSRF, до
 * прав: аноним по-прежнему получает 401, а не узнаёт, что функция есть. Право
 * маршрута объявляется как обычно — пометка его не заменяет.
 */
export const RequireFeature = (feature: FeatureName) => SetMetadata(ACCESS_FEATURE, feature);
