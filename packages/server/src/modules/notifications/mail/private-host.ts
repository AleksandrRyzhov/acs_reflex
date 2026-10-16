import { lookup } from 'node:dns/promises';
import { createNetworkMatcher, ipFamily, parseCidr, type Cidr } from '../../../common/net/cidr';

/**
 * Сети, в которых разрешена почта без шифрования (шаг 169, п. 3): частные
 * (RFC 1918, ULA), этот компьютер и link-local — корпоративный релей. Пароль по
 * сети без шифрования уходит открытым текстом, в интернет так нельзя.
 */
const PRIVATE_NETWORKS: readonly Cidr[] = [
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '::1/128',
  'fc00::/7',
  'fe80::/10',
].map((value) => parseCidr(value)!);

const isPrivateIp = createNetworkMatcher(PRIVATE_NETWORKS);

/**
 * Адрес почтового сервера — в частной сети или на этом компьютере. Имя узла
 * разрешается через DNS: частными должны быть все его адреса. Не разрешилось —
 * `false` (проверка входа всё равно сообщит «нет связи»).
 */
export async function isPrivateMailHost(host: string): Promise<boolean> {
  const literal = host.replace(/^\[|\]$/g, '');
  if (ipFamily(literal) !== null) return isPrivateIp(literal);
  if (literal.toLowerCase() === 'localhost') return true;
  try {
    const addresses = await lookup(literal, { all: true });
    return addresses.length > 0 && addresses.every((entry) => isPrivateIp(entry.address));
  } catch {
    return false;
  }
}
