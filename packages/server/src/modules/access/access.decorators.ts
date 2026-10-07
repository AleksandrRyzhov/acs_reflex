import { SetMetadata } from '@nestjs/common';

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
