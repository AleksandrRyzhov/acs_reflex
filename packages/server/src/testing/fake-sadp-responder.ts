import { createSocket, type Socket } from 'node:dgram';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DgramSadpTransport, SADP_GROUP, type SadpTransport } from '../modules/devices/discovery/isapi/sadp-transport';
import { DEFAULT_DEVICE_DISCOVERY_SETTINGS } from '../modules/devices/discovery/device-discovery.settings';

/**
 * A segment of terminals answering SADP (step 222). The answer is the recon
 * sample of a real `ProbeMatch` (В24) with the device's fields put in, sent to
 * the sender's address and port — as the terminal does (В23). `inquiry_v32`
 * and anything else stay unanswered.
 */

const SAMPLE = readFileSync(
  join(import.meta.dir, '../../../../docs/iflow/recon/F-KD-3323PMC-V4.48.40/discovery/sadp-search-inquiry.xml'),
  'utf8',
);

export interface FakeSadpDevice {
  model?: string;
  serialNumber: string;
  /** `AA:BB:CC:DD:EE:FF`; sent the terminal's way — `aa-bb-…`. */
  macAddress: string;
  host: string;
  mask?: string;
  gateway?: string;
  httpPort?: number;
  activated?: boolean;
  firmware?: string;
}

export interface FakeSadpResponder {
  readonly port: number;
  /** `inquiry` probes received (each copy counts). */
  readonly probes: number;
  devices: FakeSadpDevice[];
  stop(): Promise<void>;
}

export interface FakeSadpResponderOptions {
  devices: FakeSadpDevice[];
  /** `127.0.0.1` and port 0 in tests; `0.0.0.0:37020` with `joinGroupOn` for dev:devices. */
  address?: string;
  port?: number;
  /** Join the SADP group on these interface addresses (a failed join on one is skipped). */
  joinGroupOn?: string[];
}

const escapeXml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function probeMatchOf(device: FakeSadpDevice, uuid: string): string {
  const fields: Record<string, string> = {
    Uuid: uuid,
    DeviceDescription: device.model ?? 'F-KD-3323PMC',
    DeviceSN: device.serialNumber,
    MAC: device.macAddress.toLowerCase().replaceAll(':', '-'),
    IPv4Address: device.host,
    IPv4SubnetMask: device.mask ?? '255.255.255.0',
    IPv4Gateway: device.gateway ?? '192.168.0.1',
    HttpPort: String(device.httpPort ?? 80),
    SoftwareVersion: device.firmware ?? 'V4.48.40build 260629',
    Activated: String(device.activated ?? true),
  };
  let xml = SAMPLE;
  for (const [name, value] of Object.entries(fields)) {
    xml = xml.replace(new RegExp(`<${name}>[^<]*</${name}>`), `<${name}>${escapeXml(value)}</${name}>`);
  }
  return xml;
}

export async function startFakeSadpResponder(options: FakeSadpResponderOptions): Promise<FakeSadpResponder> {
  const socket: Socket = createSocket({ type: 'udp4', reuseAddr: true });
  let probes = 0;
  const state = { devices: options.devices };
  socket.on('message', (message, from) => {
    const text = message.toString('utf8');
    if (!/<Types>inquiry<\/Types>/.test(text)) return;
    const uuid = /<Uuid>([^<]*)<\/Uuid>/.exec(text)?.[1];
    if (!uuid) return;
    probes += 1;
    for (const device of state.devices) socket.send(Buffer.from(probeMatchOf(device, uuid), 'utf8'), from.port, from.address);
  });
  await new Promise<void>((resolve, reject) => {
    socket.once('error', reject);
    socket.bind({ address: options.address ?? '127.0.0.1', port: options.port ?? 0 }, () => {
      socket.off('error', reject);
      resolve();
    });
  });
  socket.on('error', () => undefined);
  for (const address of options.joinGroupOn ?? []) {
    try {
      socket.addMembership(SADP_GROUP, address);
    } catch {
      // Some adapters (VPN, virtual switches) refuse the group — the others still hear it.
    }
  }
  return {
    port: socket.address().port,
    get probes() {
      return probes;
    },
    get devices() {
      return state.devices;
    },
    set devices(value: FakeSadpDevice[]) {
      state.devices = value;
    },
    stop: () => new Promise<void>((resolve) => socket.close(() => resolve())),
  };
}

/** The real dgram transport, but unicast to the fake on loopback instead of the segment. */
export function loopbackSadpTransport(port: number): SadpTransport {
  return new DgramSadpTransport({
    interfaces: () => [{ address: '127.0.0.1', broadcast: '127.0.0.1' }],
    targets: () => [{ address: '127.0.0.1', port }],
    maxReplies: DEFAULT_DEVICE_DISCOVERY_SETTINGS.maxDevices * 8,
    maxReplyBytes: DEFAULT_DEVICE_DISCOVERY_SETTINGS.maxReplyBytes,
  });
}
