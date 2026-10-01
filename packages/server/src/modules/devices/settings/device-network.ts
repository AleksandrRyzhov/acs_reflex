/**
 * Pure part of the IP address change (step 123; stage2 plan, «Настройки, сеть,
 * управление дверью»; ADR-0022, «Смена сети»): the ISAPI resource, no I/O.
 *
 * Recon read the resource (`system/network-interface1-ipAddress.xml`) but
 * never wrote it (В15 is open — step 129): the write follows the same
 * read → modify → write of the whole object as `Door/param` (ADR-0022, п. 4).
 */
import type { DeviceNetworkView } from '@reflex/shared';
import { serializeXml, type XmlElement } from '../isapi/xml';

/** XML only, as every `System/*` resource of the terminal (recon В1). */
export const NETWORK_ADDRESS_PATH = '/ISAPI/System/Network/interfaces/1/ipAddress';

export function networkViewOf(root: XmlElement): DeviceNetworkView {
  const text = (element: XmlElement | undefined) => element?.text.trim() || null;
  return {
    addressingType: text(root.child('addressingType')),
    ipAddress: text(root.child('ipAddress')),
    subnetMask: text(root.child('subnetMask')),
    gateway: text(root.child('DefaultGateway')?.child('ipAddress')),
  };
}

/**
 * The object to PUT: the one read, with the new address and `static`
 * addressing. Everything else — mask, gateway, DNS, elements we do not know —
 * goes back as it came, so a firmware that resets omitted fields resets
 * nothing. `static` because the plan allows only a static address: an address
 * written under `dhcp` is ignored by the terminal, or overwritten by the next
 * lease. The mask and gateway of a DHCP terminal are the lease's — kept.
 *
 * `null` — the object is not one we can change: no address of its own, or not
 * IPv4 (the system addresses terminals by IPv4 only here).
 */
export function withNewAddress(root: XmlElement, host: string): string | null {
  const address = root.child('ipAddress');
  if (root.localName !== 'IPAddress' || address === undefined) return null;
  const version = root.childText('ipVersion')?.trim();
  // `dual` carries the v4 address in `ipAddress` too; only `v6` has none.
  if (version === 'v6') return null;
  address.setText(host);
  root.child('addressingType')?.setText('static');
  return serializeXml(root);
}
