import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { AppException, matchReportedModel, type DeviceDiscoveryResult, type DiscoveredDevice } from '@reflex/shared';
import { createNetworkMatcher } from '../../../common/net/cidr';
import { PrismaService } from '../../../database/prisma.service';
import { DEVICE_ADDRESS_POLICY, type DeviceAddressPolicy } from '../connection/device-address-policy';
import { DevicesRepository } from '../devices.repository';
import { DEVICE_DISCOVERY_SETTINGS, type DeviceDiscoverySettings } from './device-discovery.settings';
import { DEVICE_DISCOVERY_SOURCES, type DeviceDiscoverySource, type FoundDevice } from './discovery-source';
import { SadpUnavailableError } from './isapi/sadp-transport';
import { SERVER_NETWORKS, type ServerNetworks } from './server-networks';

/**
 * Devices in the server's subnet (step 222, ADR-0044, п. 1–3). On demand only,
 * one search per server at a time; the result lives in memory for a few
 * seconds and nothing is written to disk. The search never connects to what
 * it found: the answer only fills the form, the connection check decides.
 */
@Injectable()
export class DeviceDiscoveryService implements OnModuleDestroy {
  private readonly logger = new Logger(DeviceDiscoveryService.name);
  private readonly shutdown = new AbortController();
  private running: Promise<DeviceDiscoveryResult> | null = null;
  private last: { result: DeviceDiscoveryResult; at: number } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: DevicesRepository,
    @Inject(DEVICE_ADDRESS_POLICY) private readonly addressPolicy: DeviceAddressPolicy,
    @Inject(DEVICE_DISCOVERY_SOURCES) private readonly sources: readonly DeviceDiscoverySource[],
    @Inject(SERVER_NETWORKS) private readonly serverNetworks: ServerNetworks,
    @Inject(DEVICE_DISCOVERY_SETTINGS) private readonly settings: DeviceDiscoverySettings,
  ) {}

  onModuleDestroy(): void {
    this.shutdown.abort();
  }

  /** A second call during a search gets the same search; a fresh result is given again without a broadcast. */
  search(): Promise<DeviceDiscoveryResult> {
    if (this.last && Date.now() - this.last.at < this.settings.resultTtlMs) return Promise.resolve(this.last.result);
    if (this.running) return this.running;
    this.running = this.run()
      .then((result) => {
        this.last = { result, at: Date.now() };
        return result;
      })
      .finally(() => {
        this.running = null;
      });
    return this.running;
  }

  private async run(): Promise<DeviceDiscoveryResult> {
    const started = performance.now();
    const outcomes = await Promise.allSettled(this.sources.map((source) => source.search(this.shutdown.signal)));
    const found: FoundDevice[] = [];
    let unavailable = 0;
    for (const outcome of outcomes) {
      if (outcome.status === 'fulfilled') {
        found.push(...outcome.value);
        continue;
      }
      if (!(outcome.reason instanceof SadpUnavailableError)) throw outcome.reason;
      unavailable += 1;
      this.logger.warn(`discovery: source unavailable (${outcome.reason.osCodes.join(', ') || 'no IPv4 interfaces'})`);
    }
    if (unavailable === this.sources.length) throw new AppException('device.discoveryUnavailable');

    const devices = await this.compare(found.slice(0, this.settings.maxDevices));
    this.logger.log(`discovery: ${devices.length} devices, ${Math.round(performance.now() - started)} ms`);
    return { searchedAt: new Date().toISOString(), devices };
  }

  /** Against the system (one query) and the catalog; sorted the way the operator picks. */
  private async compare(found: readonly FoundDevice[]): Promise<DiscoveredDevice[]> {
    const serials = found.flatMap((device) => (device.serialNumber ? [device.serialNumber] : []));
    const known = await this.repository.findByIdentities(
      this.prisma,
      serials,
      found.map((device) => device.macAddress),
    );
    // «Был в системе» (шаг 221) — одним запросом по всем серийным номерам ответа.
    const retired = await this.repository.findRetiredBySerials(this.prisma, serials);
    const bySerial = new Map(known.filter((row) => row.serialNumber).map((row) => [row.serialNumber!, row]));
    const byMac = new Map(known.filter((row) => row.macAddress).map((row) => [row.macAddress!.toUpperCase(), row]));
    const inServerSubnet = createNetworkMatcher(this.serverNetworks());

    return found
      .map((device): DiscoveredDevice => {
        const entry = device.model === null ? null : matchReportedModel(device.driver, device.model);
        const match = (device.serialNumber ? bySerial.get(device.serialNumber) : undefined) ?? byMac.get(device.macAddress);
        const deletion = match || !device.serialNumber ? undefined : retired.get(device.serialNumber);
        return {
          ...device,
          catalogModel: entry?.addable ? entry.key : null,
          addressAllowed: this.addressPolicy.check(device.host) === 'allowed',
          sameSubnet: inServerSubnet(device.host),
          inSystem: match ? { deviceId: match.id, name: match.name } : null,
          retired: deletion ? { name: deletion.name, deletedAt: deletion.deletedAt.toISOString() } : null,
        };
      })
      .sort((a, b) => rank(a) - rank(b) || ipv4Order(a.host) - ipv4Order(b.host));
  }
}

/** New and supported first, then not activated, then already in the system, unsupported last. */
function rank(device: DiscoveredDevice): number {
  if (device.catalogModel === null) return 3;
  if (device.inSystem) return 2;
  return device.activated ? 0 : 1;
}

function ipv4Order(host: string): number {
  return host.split('.').reduce((value, octet) => value * 256 + Number(octet), 0);
}
