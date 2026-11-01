import { isIP } from 'node:net';
import type { FoundDevice } from '../discovery-source';
import { parseXml, XmlError, type XmlElement } from '../../isapi/xml';

/**
 * SADP messages (step 222, recon В23–В24): the `inquiry` probe and its
 * `ProbeMatch` answer. The answer is unsigned and anyone in the segment can
 * send one (ADR-0044, п. 2), so parsing is strict and anything odd is dropped
 * rather than repaired.
 */

/** Longest field we accept; the real ones are ≤ 64 (serial number — 38). */
const MAX_FIELD_LENGTH = 128;

const MAC = /^[0-9a-f]{2}([-:][0-9a-f]{2}){5}$/i;

/** `inquiry` is the only type the terminal answers (В23: `inquiry_v32` and unicast stay silent). */
export function buildInquiry(uuid: string): Buffer {
  return Buffer.from(`<?xml version="1.0" encoding="utf-8"?><Probe><Uuid>${uuid}</Uuid><Types>inquiry</Types></Probe>`, 'utf8');
}

/**
 * A `ProbeMatch` of our probe → what the device says about itself, in the
 * form `deviceInfo` uses, so the rest of the system compares like with like
 * (В24): MAC `88-de-39-…` → `88:DE:39:…`, firmware `V4.48.40build 260629` →
 * `V4.48.40 build 260629`. `null` — not ours, not a ProbeMatch, or malformed.
 */
export function parseProbeMatch(body: Uint8Array | string, expectedUuid: string, maxBytes: number): Omit<FoundDevice, 'driver'> | null {
  let root: XmlElement;
  try {
    root = parseXml(body, { maxBytes, maxDepth: 4, maxNodes: 512 });
  } catch (error) {
    if (error instanceof XmlError) return null;
    throw error;
  }
  if (root.localName !== 'ProbeMatch') return null;
  for (const element of root.elements) {
    if (element.text.length > MAX_FIELD_LENGTH) return null;
  }
  const field = (name: string): string | null => {
    const value = root.childText(name)?.trim();
    return value ? value : null;
  };
  if (field('Uuid')?.toUpperCase() !== expectedUuid.toUpperCase()) return null;

  const mac = field('MAC');
  const host = field('IPv4Address');
  if (mac === null || !MAC.test(mac) || host === null || isIP(host) !== 4) return null;
  const ipv4 = (value: string | null): string | null => (value !== null && isIP(value) === 4 ? value : null);
  const port = Number(field('HttpPort'));

  return {
    macAddress: mac.toUpperCase().replaceAll('-', ':'),
    serialNumber: field('DeviceSN'),
    model: field('DeviceDescription'),
    firmwareVersion: field('SoftwareVersion')?.replace(/(\S)build\b/, '$1 build') ?? null,
    host,
    mask: ipv4(field('IPv4SubnetMask')),
    gateway: ipv4(field('IPv4Gateway')),
    httpPort: Number.isInteger(port) && port > 0 && port <= 65_535 ? port : null,
    // Firmware without activation has no such field — it is usable as it is.
    activated: field('Activated') !== 'false',
  };
}
