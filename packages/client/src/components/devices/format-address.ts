import type { DeviceItem } from '@reflex/shared';

/** `host` или `host:порт`; IPv6 в квадратных скобках, чтобы порт не слился с адресом. */
export function formatAddress(device: Pick<DeviceItem, 'host' | 'port'>): string {
  const host = device.host?.includes(':') ? `[${device.host}]` : (device.host ?? '');
  return device.port === null ? host : `${host}:${device.port}`;
}
