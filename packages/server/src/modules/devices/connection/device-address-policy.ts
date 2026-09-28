import { AppException, formatErrorMessage } from '@reflex/shared';
import { createNetworkMatcher, ipFamily, parseCidr, type Cidr } from '../../../common/net/cidr';

/** DI token of the DeviceAddressPolicy instance — built by a factory from AppConfigService. */
export const DEVICE_ADDRESS_POLICY = Symbol('DEVICE_ADDRESS_POLICY');

export type DeviceAddressVerdict = 'allowed' | 'notIp' | 'notAllowed';

const LOOPBACK: readonly Cidr[] = [
  { address: '127.0.0.0', prefix: 8, family: 'ipv4' },
  { address: '::1', prefix: 128, family: 'ipv6' },
];

/**
 * Which addresses the server may connect to as a device (stage2-devices.md,
 * «Транспорт ISAPI», «Безопасность»). The server dials the address an operator
 * typed in and sends it the device password and, later, pins and photos;
 * without a network list the form would be a way to make the server talk to
 * anything it can reach.
 *
 * Only IP literals are accepted, not host names. A name is checked against the
 * list once but resolved again on every connection, so DNS could later point it
 * outside the allowed networks; terminals have static addresses anyway
 * (installer docs, step 128).
 *
 * Loopback is allowed only outside production: the fake device of the tests
 * (testing/fake-isapi-device.ts) listens on 127.0.0.1, a real terminal never does.
 */
export class DeviceAddressPolicy {
  private readonly allowed: (ip: string) => boolean;

  constructor(networks: readonly string[], options: { allowLoopback: boolean }) {
    const parsed = networks.map((network) => {
      const cidr = parseCidr(network);
      // env.schema.ts has already validated the list; this only guards direct construction.
      if (!cidr) throw new Error(`Invalid network in DEVICE_ALLOWED_NETWORKS: ${network}`);
      return cidr;
    });
    this.allowed = createNetworkMatcher(options.allowLoopback ? [...parsed, ...LOOPBACK] : parsed);
  }

  check(host: string): DeviceAddressVerdict {
    if (ipFamily(host) === null) return 'notIp';
    return this.allowed(host) ? 'allowed' : 'notAllowed';
  }

  /** For services: the form highlights the `host` field by `fieldErrors.host`. */
  assertAllowed(host: string): void {
    const verdict = this.check(host);
    if (verdict === 'allowed') return;
    const code = verdict === 'notIp' ? 'device.addressNotIp' : 'device.addressNotAllowed';
    throw new AppException(code, { host }, { fieldErrors: { host: formatErrorMessage(code, { host }) } });
  }
}
