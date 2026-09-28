import { BlockList, isIP } from 'node:net';

export type IpFamily = 'ipv4' | 'ipv6';

export interface Cidr {
  readonly address: string;
  readonly prefix: number;
  readonly family: IpFamily;
}

/** IP family of a literal address, or `null` for anything else (host names, zone ids, garbage). */
export function ipFamily(value: string): IpFamily | null {
  const version = isIP(value);
  if (version === 4) return 'ipv4';
  if (version === 6) return 'ipv6';
  return null;
}

/** Parses `10.0.0.0/8` or `fc00::/7`. A bare address is not a network here: the prefix is required. */
export function parseCidr(value: string): Cidr | null {
  const match = /^([^/\s]+)\/(\d{1,3})$/.exec(value.trim());
  if (!match) return null;
  const address = match[1]!;
  const prefix = Number(match[2]);
  const family = ipFamily(address);
  if (!family) return null;
  if (prefix > (family === 'ipv4' ? 32 : 128)) return null;
  return { address, prefix, family };
}

/**
 * Membership test for a set of networks. Built on node:net BlockList (available in Bun):
 * it also matches IPv4-mapped IPv6 (`::ffff:10.0.0.1`) against IPv4 networks.
 */
export function createNetworkMatcher(networks: readonly Cidr[]): (ip: string) => boolean {
  const list = new BlockList();
  for (const network of networks) list.addSubnet(network.address, network.prefix, network.family);
  return (ip) => {
    const family = ipFamily(ip);
    return family !== null && list.check(ip, family);
  };
}
