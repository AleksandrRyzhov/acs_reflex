import { networkInterfaces } from 'node:os';
import type { Cidr } from '../../../common/net/cidr';

/** DI token: the server's IPv4 networks — tests give their own. */
export const SERVER_NETWORKS = Symbol('SERVER_NETWORKS');

export type ServerNetworks = () => Cidr[];

/** Networks of the server's interfaces (address + prefix from the netmask), without loopback. */
export const systemServerNetworks: ServerNetworks = () => {
  const out: Cidr[] = [];
  for (const list of Object.values(networkInterfaces())) {
    for (const entry of list ?? []) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      const prefix = entry.netmask.split('.').reduce((bits, octet) => bits + countBits(Number(octet)), 0);
      out.push({ address: entry.address, prefix, family: 'ipv4' });
    }
  }
  return out;
};

function countBits(octet: number): number {
  let bits = 0;
  for (let value = octet; value > 0; value >>= 1) bits += value & 1;
  return bits;
}
