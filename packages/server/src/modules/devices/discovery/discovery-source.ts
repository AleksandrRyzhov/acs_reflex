import { assertNever, type DeviceDriver, type DiscoveredDevice } from '@reflex/shared';
import type { DeviceDiscoverySettings } from './device-discovery.settings';
import { SadpDiscoverySource } from './isapi/sadp-discovery-source';
import type { SadpTransport } from './isapi/sadp-transport';

/** What a source found — before the comparison with the system and the catalog. */
export type FoundDevice = Omit<DiscoveredDevice, 'catalogModel' | 'addressAllowed' | 'sameSubnet' | 'inSystem' | 'retired'>;

/**
 * A driver's way to find its devices in the server's subnet (ADR-0046, п. 8):
 * the mechanism is the driver's, the comparison with the system is common.
 */
export interface DeviceDiscoverySource {
  readonly driver: DeviceDriver;
  search(signal: AbortSignal): Promise<FoundDevice[]>;
}

/** DI token: the sources of all drivers. */
export const DEVICE_DISCOVERY_SOURCES = Symbol('DEVICE_DISCOVERY_SOURCES');

export interface DiscoverySourceDependencies {
  sadpTransport: SadpTransport;
  settings: DeviceDiscoverySettings;
}

/**
 * Источник поиска драйвера (ADR-0046, п. 10). `null` — у драйвера нет поиска в
 * сети (ZKTeco Push: терминал сам приходит на `/iclock`, ADR-0053).
 */
export function discoverySourceOf(
  driver: DeviceDriver,
  dependencies: DiscoverySourceDependencies,
): DeviceDiscoverySource | null {
  switch (driver) {
    case 'isapi':
      return new SadpDiscoverySource(dependencies.sadpTransport, dependencies.settings);
    case 'zkteco':
      return null;
    default:
      return assertNever(driver);
  }
}
