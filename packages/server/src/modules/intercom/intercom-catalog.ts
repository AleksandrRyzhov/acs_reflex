import { findCatalogModel } from '@reflex/shared';

/** Модель с домофонией (справочник устройств). Контроллеру SIP и справочник не заливаются. */
export function isIntercomModel(catalogModel: string): boolean {
  return findCatalogModel(catalogModel)?.intercom === true;
}
