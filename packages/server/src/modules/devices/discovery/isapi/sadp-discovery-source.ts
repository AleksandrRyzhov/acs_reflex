import { randomUUID } from 'node:crypto';
import type { DeviceDiscoverySettings } from '../device-discovery.settings';
import type { DeviceDiscoverySource, FoundDevice } from '../discovery-source';
import { buildInquiry, parseProbeMatch } from './sadp-messages';
import type { SadpTransport } from './sadp-transport';

/** Hikvision/iFlow terminals of the server's subnet over SADP (step 222). */
export class SadpDiscoverySource implements DeviceDiscoverySource {
  readonly driver = 'isapi' as const;

  constructor(
    private readonly transport: SadpTransport,
    private readonly settings: DeviceDiscoverySettings,
  ) {}

  async search(signal: AbortSignal): Promise<FoundDevice[]> {
    const uuid = randomUUID().toUpperCase();
    const replies = await this.transport.exchange(buildInquiry(uuid), this.settings.windowMs, signal);
    // One terminal answers each copy of the probe (multicast, broadcasts, every
    // interface) — the same device; the last answer wins.
    const byMac = new Map<string, FoundDevice>();
    for (const reply of replies) {
      const found = parseProbeMatch(reply.body, uuid, this.settings.maxReplyBytes);
      if (found) byMac.set(found.macAddress, { driver: this.driver, ...found });
    }
    return [...byMac.values()];
  }
}
