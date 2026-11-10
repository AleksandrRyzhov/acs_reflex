/**
 * Публичный API пакета @reflex/shared.
 *
 * Здесь собирается всё, что разделяют сервер и клиент:
 * коды ошибок, реестр прав, каталог событий, Zod-схемы, тексты.
 */

/** Версия контракта между клиентом и сервером. */
export const CONTRACT_VERSION = '1' as const;

export * from './departments/tree';
export * from './devices/catalog';
export * from './errors';
export * from './schedules/intervals';
export * from './schedules/inside';
export * from './events/catalog';
export * from './events/access-catalog';
export * from './events/severity';
export * from './events/sse-timing';
export * from './events/sse-frame';
export * from './events/live-sections';
export * from './intercom/media-frame';
export * from './intercom/calls';
export * from './intercom/numbers';
export * from './intercom/talk';
export * from './lang/assert-never';
export * from './messages/ui';
export * from './messages/reports';
export * from './messages/work-time';
export * from './reports/catalog';
export * from './reports/chart';
export * from './reports/document';
export * from './reports/document-number';
export * from './reports/document-original';
export * from './reports/params';
export * from './reports/period';
export * from './reports/presence';
export * from './reports/presets';
export * from './reports/result';
export * from './time/zoned';
export * from './storage/settings';
export * from './storage/overview';
export * from './storage/archive';
export * from './messages/notifications';
export * from './notifications/content';
export * from './notifications/delivery';
export * from './notifications/delivery-schedule';
export * from './notifications/format';
export * from './notifications/report-summary';
export * from './notifications/triggers';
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
export * from './schemas/device-discovery';
export * from './schemas/backup';
export * from './schemas/health';
export * from './schemas/system';
export * from './schemas/device-settings';
export * from './schemas/device-sync';
export * from './schemas/position';
export * from './schemas/schedule';
export * from './schemas/territory';
export * from './schemas/telegram';
export * from './schemas/mail';
export * from './schemas/notification-recipient';
export * from './schemas/notification-channel';
export * from './schemas/notification-rule';
export * from './schemas/report-delivery';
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
export * from './schemas/absence';
export * from './schemas/holiday';
export * from './schemas/work-schedule';
export * from './schemas/work-schedule-assignment';
export * from './work-time/absences';
export * from './work-time/attendance';
export * from './work-time/assignments';
export * from './work-time/holidays';
export * from './work-time/schedule';
export * from './territories/movement';
export { setupZodLocale } from './schemas/setup';
