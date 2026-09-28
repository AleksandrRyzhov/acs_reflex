import { describe, expect, it } from 'bun:test';
import { createNetworkMatcher, ipFamily, parseCidr } from './cidr';

describe('parseCidr', () => {
  it('разбирает IPv4 и IPv6', () => {
    expect(parseCidr('192.168.0.0/16')).toEqual({ address: '192.168.0.0', prefix: 16, family: 'ipv4' });
    expect(parseCidr(' fc00::/7 ')).toEqual({ address: 'fc00::', prefix: 7, family: 'ipv6' });
  });

  it('отвергает адрес без префикса, имя узла и префикс вне диапазона', () => {
    expect(parseCidr('192.168.0.1')).toBeNull();
    expect(parseCidr('terminal.local/24')).toBeNull();
    expect(parseCidr('10.0.0.0/33')).toBeNull();
    expect(parseCidr('fc00::/129')).toBeNull();
    expect(parseCidr('300.0.0.0/8')).toBeNull();
    expect(parseCidr('')).toBeNull();
  });
});

describe('ipFamily', () => {
  it('различает IPv4, IPv6 и всё остальное', () => {
    expect(ipFamily('10.1.2.3')).toBe('ipv4');
    expect(ipFamily('fd00::1')).toBe('ipv6');
    expect(ipFamily('terminal.local')).toBeNull();
    expect(ipFamily('10.1.2.3:80')).toBeNull();
    expect(ipFamily('')).toBeNull();
  });
});

describe('createNetworkMatcher', () => {
  const matches = createNetworkMatcher([parseCidr('192.168.10.0/24')!, parseCidr('fc00::/7')!]);

  it('адрес внутри сети — да, снаружи — нет', () => {
    expect(matches('192.168.10.64')).toBe(true);
    expect(matches('192.168.11.64')).toBe(false);
    expect(matches('fd12::64')).toBe(true);
    expect(matches('2001:db8::1')).toBe(false);
  });

  it('IPv4, записанный как IPv6 (::ffff:…), проверяется по IPv4-сетям', () => {
    // Иначе запись ::ffff:8.8.8.8 обходила бы список, а ::ffff:192.168.10.64 — отвергалась.
    expect(matches('::ffff:192.168.10.64')).toBe(true);
    expect(matches('::ffff:8.8.8.8')).toBe(false);
  });

  it('не IP — нет', () => {
    expect(matches('localhost')).toBe(false);
  });
});
