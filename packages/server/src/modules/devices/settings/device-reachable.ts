import { AppException } from '@reflex/shared';
import { connectionGap } from '../connection/device-clients';
import type { DeviceConnections } from '../connection/device-connections';
import type { RuntimeDevice } from '../devices.repository';

/**
 * An operator's command goes to the terminal now and the operator waits for
 * its answer (door and reboot — step 120, IP change — step 123): enabled,
 * configured, the password accepted, not quarantined, and on the line. Not
 * necessarily adopted: none of these commands sends anyone's data. A
 * quarantined device is another terminal answering at the device's address:
 * it gets nothing from us until the operator confirms it.
 */
export function assertReachable(device: RuntimeDevice | null, connections: DeviceConnections): asserts device is RuntimeDevice {
  if (!device) throw new AppException('common.notFound');
  const params = { name: device.name, deviceId: device.id };

  if (!device.enabled) throw new AppException('device.disabled', params);
  if (connectionGap(device) !== null) throw new AppException('device.notConfigured', params);
  if (device.authFailedAt !== null) throw new AppException('device.authStopped', params);
  if (device.adoptionState === 'replaced') throw new AppException('device.quarantined', params);
  if (connections.onlineSince(device.id) === null) throw new AppException('device.notOnline', params);
}
