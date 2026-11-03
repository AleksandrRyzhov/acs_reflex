import { DEVICE_CATALOG } from '@reflex/shared';
import { Prisma } from '../../../../generated/prisma/client';

/**
 * Номера, которые можно набрать с терминала (шаг 211, ADR-0042).
 * Подзапрос, не WITH: вызывающий вкладывает его в свой запрос. Без VIEW —
 * тестовая база копирует таблицы миграций, не представления.
 *
 * Можно набрать = `all_terminals` ИЛИ терминал в списке ИЛИ его зона
 * (`devices.territory_id`) в списке зон. Без размещения — только первые два.
 */
export function numbersAllowedOn(deviceId: string): Prisma.Sql {
  return Prisma.sql`SELECT n.id
    FROM intercom_numbers n
    WHERE n.all_terminals
       OR EXISTS (
         SELECT 1 FROM intercom_number_devices nd
         WHERE nd.number_id = n.id AND nd.device_id = ${deviceId}::uuid
       )
       OR EXISTS (
         SELECT 1 FROM intercom_number_territories nt
         JOIN devices d ON d.id = ${deviceId}::uuid AND d.territory_id = nt.territory_id
         WHERE nt.number_id = n.id
       )`;
}

/** Ключи справочника устройств с видом «терминал»: контроллер номер не получает. */
function terminalCatalogModels(): readonly string[] {
  return DEVICE_CATALOG.filter((model) => model.kind === 'faceTerminal').map((model) => model.key);
}

/**
 * Сколько терминалов получат каждый номер — те же правила, что `numbersAllowedOn`,
 * только устройства вида «терминал». Один запрос на список, не на номер.
 */
export function receivingTerminalCountsSql(): Prisma.Sql {
  const models = terminalCatalogModels();
  return Prisma.sql`SELECT n.id, count(d.id)::int AS count
    FROM intercom_numbers n
    LEFT JOIN devices d
      ON d.catalog_model IN (${Prisma.join(models)})
     AND (
       n.all_terminals
       OR EXISTS (
         SELECT 1 FROM intercom_number_devices nd
         WHERE nd.number_id = n.id AND nd.device_id = d.id
       )
       OR EXISTS (
         SELECT 1 FROM intercom_number_territories nt
         WHERE nt.number_id = n.id AND nt.territory_id = d.territory_id
       )
     )
    GROUP BY n.id`;
}
