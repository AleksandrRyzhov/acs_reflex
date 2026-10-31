import { findCatalogModel, type DeviceDriver } from '@reflex/shared';

/**
 * The driver of a device — from its catalog entry, it is not stored
 * (ADR-0046, п. 5). `null` — the key is unknown to this release (a rollback):
 * `connectionGap` keeps such a device off the line (`modelUnknown`).
 */
export function driverOf(device: { catalogModel: string }): DeviceDriver | null {
  return findCatalogModel(device.catalogModel)?.driver ?? null;
}
