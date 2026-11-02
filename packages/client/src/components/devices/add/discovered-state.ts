import type { DiscoveredDevice } from '@reflex/shared';

/**
 * Почему найденное устройство нельзя выбрать (ADR-0044, п. 3; ADR-0046, п. 8):
 * - `notActivated`    — пароль и адрес задаются на экране терминала;
 * - `inSystem`        — уже добавлено (по серийному номеру, иначе по MAC);
 * - `notSupported`    — модели нет в справочнике (или её больше нельзя добавлять);
 * - `modelUndetected` — модель не сообщена: какой справочник ни выбери, только вручную;
 * - `notAllowed`      — адрес вне `DEVICE_ALLOWED_NETWORKS`: сервер к нему не подключится.
 */
export type DiscoveredBlock = 'notActivated' | 'inSystem' | 'notSupported' | 'modelUndetected' | 'notAllowed';

/** `null` — строку можно выбрать. Первая причина по порядку — та, что видит оператор. */
export function discoveredBlock(device: DiscoveredDevice): DiscoveredBlock | null {
  if (!device.activated) return 'notActivated';
  if (device.inSystem !== null) return 'inSystem';
  if (device.catalogModel === null) return device.model === null ? 'modelUndetected' : 'notSupported';
  if (!device.addressAllowed) return 'notAllowed';
  return null;
}

/** Выбранное, если оно всё ещё в списке и его можно выбрать (после «Искать снова» оно могло пропасть). */
export function selectedDiscovered(devices: readonly DiscoveredDevice[], macAddress: string | null): DiscoveredDevice | null {
  if (macAddress === null) return null;
  const device = devices.find((item) => item.macAddress === macAddress);
  return device && discoveredBlock(device) === null ? device : null;
}
