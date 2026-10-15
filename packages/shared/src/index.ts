/**
 * Публичный API пакета @reflex/shared.
 *
 * Здесь собирается всё, что разделяют сервер и клиент:
 * коды ошибок, реестр прав, каталог событий, Zod-схемы, тексты.
 */

/** Версия контракта между клиентом и сервером. */
export const CONTRACT_VERSION = '1' as const;

export * from './departments/tree';
export * from './errors';
export * from './schedules/intervals';
export * from './events/catalog';
export * from './events/access-catalog';
export * from './events/severity';
export * from './events/sse-timing';
export * from './messages/ui';
export * from './messages/notifications';
export * from './notifications/content';
export * from './notifications/delivery';
export * from './permissions/catalog';
export * from './personas/name';
export * from './personas/validity';
export * from './personas/filter';
export * from './personas/plate';
export * from './personas/search-date';
export * from './schemas/access-group';
export * from './schemas/activation';
export * from './schemas/auth';
export * from './schemas/common';
export * from './schemas/department';
export * from './schemas/device';
export * from './schemas/device-diagnostics';
export * from './schemas/backup';
export * from './schemas/health';
export * from './schemas/system';
export * from './schemas/device-settings';
export * from './schemas/device-sync';
export * from './schemas/position';
export * from './schemas/schedule';
export * from './schemas/territory';
export * from './schemas/telegram';
export * from './schemas/notification-recipient';
export * from './schemas/journal';
export * from './schemas/persona';
export * from './schemas/persona-bulk';
export * from './schemas/persona-card';
export * from './schemas/persona-history';
export * from './schemas/persona-photo';
export * from './schemas/persona-pin';
export * from './schemas/persona-plate';
export * from './schemas/photo-control';
export * from './schemas/user';
export * from './territories/movement';
export { setupZodLocale } from './schemas/setup';
