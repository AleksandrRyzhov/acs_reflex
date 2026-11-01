import { createSocket, type Socket } from 'node:dgram';
import { networkInterfaces } from 'node:os';
import { Logger } from '@nestjs/common';

/** DI token of the SADP transport — tests send to a fake on loopback instead of the segment. */
export const SADP_TRANSPORT = Symbol('SADP_TRANSPORT');

export const SADP_PORT = 37020;
export const SADP_GROUP = '239.255.255.250';

export type SadpReply = { from: string; body: Buffer };

export interface SadpTransport {
  /** Sends the probe and collects datagrams until the window ends or `signal` fires. */
  exchange(probe: Buffer, windowMs: number, signal: AbortSignal): Promise<SadpReply[]>;
}

/** No interface could send the probe: there is nothing to search with. */
export class SadpUnavailableError extends Error {
  constructor(readonly osCodes: readonly string[]) {
    super(`SADP: no interface could send (${osCodes.join(', ') || 'no IPv4 interfaces'})`);
  }
}

export type SadpInterface = { address: string; broadcast: string };
export type SadpTarget = { address: string; port: number };

export type DgramSadpOptions = {
  interfaces: () => SadpInterface[];
  /** Where the probe goes from one interface. */
  targets: (iface: SadpInterface) => SadpTarget[];
  maxReplies: number;
  maxReplyBytes: number;
};

/**
 * The server's IPv4 addresses a terminal of its subnet can answer to: not
 * loopback and not a /32 (VPN tunnels — nobody to talk to there).
 */
export function serverSadpInterfaces(): SadpInterface[] {
  const out: SadpInterface[] = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const entry of list ?? []) {
      if (entry.family !== 'IPv4' || entry.internal || entry.netmask === '255.255.255.255') continue;
      const ip = entry.address.split('.').map(Number);
      const mask = entry.netmask.split('.').map(Number);
      out.push({ address: entry.address, broadcast: ip.map((octet, i) => (octet | (~mask[i]! & 255)) & 255).join('.') });
    }
  }
  return out;
}

/** Multicast, the general broadcast and the subnet broadcast (В23). */
export function segmentSadpTargets(iface: SadpInterface): SadpTarget[] {
  const addresses = new Set([SADP_GROUP, '255.255.255.255', iface.broadcast]);
  return [...addresses].map((address) => ({ address, port: SADP_PORT }));
}

/**
 * SADP over `node:dgram` (step 222). One socket per server address on an
 * ephemeral port: the terminal answers to the sender's address and port (В23),
 * so there is no need to listen on 37020 or join the group — and no clash with
 * SADP Tool or another program on the same machine. Every socket is closed
 * when the window ends, whatever happened.
 */
export class DgramSadpTransport implements SadpTransport {
  private readonly logger = new Logger(DgramSadpTransport.name);

  constructor(private readonly options: DgramSadpOptions) {}

  async exchange(probe: Buffer, windowMs: number, signal: AbortSignal): Promise<SadpReply[]> {
    const replies: SadpReply[] = [];
    const sockets: Socket[] = [];
    const failures: string[] = [];
    let sent = 0;
    try {
      for (const iface of this.options.interfaces()) {
        const socket = createSocket({ type: 'udp4' });
        sockets.push(socket);
        // A late ICMP error must not become an unhandled 'error' event.
        socket.on('error', () => undefined);
        socket.on('message', (body, info) => {
          if (replies.length >= this.options.maxReplies || body.length > this.options.maxReplyBytes) return;
          replies.push({ from: info.address, body });
        });
        try {
          await bind(socket, iface.address);
          const targets = this.options.targets(iface);
          socket.setBroadcast(true);
          if (targets.some((target) => target.address === SADP_GROUP)) {
            socket.setMulticastInterface(iface.address);
            socket.setMulticastTTL(1);
          }
          for (const target of targets) {
            try {
              await send(socket, probe, target);
              sent += 1;
            } catch (error) {
              failures.push(osCode(error));
            }
          }
        } catch (error) {
          failures.push(osCode(error));
        }
      }
      if (sent === 0) throw new SadpUnavailableError(failures);
      if (failures.length > 0) this.logger.warn(`discovery: ${failures.length} sends failed (${[...new Set(failures)].join(', ')})`);
      await window(windowMs, signal);
    } finally {
      for (const socket of sockets) {
        try {
          socket.close();
        } catch {
          // Already closed by a failed bind.
        }
      }
    }
    return replies;
  }
}

function bind(socket: Socket, address: string): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.once('error', reject);
    socket.bind({ address, port: 0 }, () => {
      socket.off('error', reject);
      resolve();
    });
  });
}

function send(socket: Socket, data: Buffer, target: SadpTarget): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.send(data, target.port, target.address, (error) => (error ? reject(error) : resolve()));
  });
}

function window(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
    function done(): void {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
  });
}

/** `EACCES`, `ENETUNREACH`… — what goes to the log, never the message with addresses. */
function osCode(error: unknown): string {
  return (error as { code?: string })?.code ?? 'unknown';
}
