import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Digest на стороне станции (шаг 213): MD5, `qop=auth`, realm `reflex`.
 * Nonce помнит адрес, которому выдан, и живёт 5 минут — чужой адрес с чужим
 * nonce не проходит, даже если ответ посчитан верным паролем.
 */

export const SIP_REALM = 'reflex';
export const SIP_NONCE_TTL_MS = 5 * 60 * 1000;

export interface SipClockNow {
  now(): number;
}

interface StoredNonce {
  address: string;
  expiresAt: number;
}

interface DigestParams {
  username: string;
  realm: string;
  nonce: string;
  uri: string;
  response: string;
  qop: string;
  nc: string;
  cnonce: string;
  algorithm: string;
}

export function sipDigestResponse(input: {
  username: string;
  password: string;
  realm: string;
  nonce: string;
  method: string;
  uri: string;
  nc: string;
  cnonce: string;
}): string {
  const md5 = (value: string) => createHash('md5').update(value).digest('hex');
  const ha1 = md5(`${input.username}:${input.realm}:${input.password}`);
  const ha2 = md5(`${input.method}:${input.uri}`);
  return md5(`${ha1}:${input.nonce}:${input.nc}:${input.cnonce}:auth:${ha2}`);
}

function parseDigest(value: string): DigestParams | null {
  if (!/^Digest\s+/i.test(value)) return null;
  const params = new Map<string, string>();
  for (const match of value.replace(/^Digest\s+/i, '').matchAll(/([a-zA-Z]+)=(?:"([^"]*)"|([^\s,]+))/g)) {
    params.set(match[1]!.toLowerCase(), match[2] ?? match[3] ?? '');
  }
  const username = params.get('username');
  const realm = params.get('realm');
  const nonce = params.get('nonce');
  const uri = params.get('uri');
  const response = params.get('response');
  if (!username || !realm || !nonce || !uri || !response) return null;
  return {
    username,
    realm,
    nonce,
    uri,
    response,
    qop: params.get('qop') ?? '',
    nc: params.get('nc') ?? '',
    cnonce: params.get('cnonce') ?? '',
    algorithm: (params.get('algorithm') ?? 'MD5').toUpperCase(),
  };
}

function sameHex(left: string, right: string): boolean {
  if (left.length !== right.length || left.length === 0) return false;
  return timingSafeEqual(Buffer.from(left), Buffer.from(right));
}

export class SipDigest {
  private readonly nonces = new Map<string, StoredNonce>();

  constructor(private readonly clock: SipClockNow) {}

  get nonceCount(): number {
    return this.nonces.size;
  }

  /** Значение заголовка `WWW-Authenticate` со свежим nonce для этого адреса. */
  challenge(address: string): string {
    const now = this.clock.now();
    for (const [nonce, stored] of this.nonces) {
      if (stored.expiresAt <= now) this.nonces.delete(nonce);
    }
    const nonce = randomBytes(16).toString('hex');
    this.nonces.set(nonce, { address, expiresAt: now + SIP_NONCE_TTL_MS });
    return `Digest realm="${SIP_REALM}", nonce="${nonce}", algorithm=MD5, qop="auth"`;
  }

  /**
   * `true` — ответ сошёлся, nonce выдан этому адресу и ещё жив.
   * Пароль и заголовок наружу не пишутся: метод только сравнивает.
   */
  verify(authorization: string, method: string, password: string, address: string): boolean {
    const params = parseDigest(authorization);
    if (!params || params.realm !== SIP_REALM || params.qop !== 'auth' || params.algorithm !== 'MD5') return false;
    if (!params.nc || !params.cnonce) return false;
    const stored = this.nonces.get(params.nonce);
    if (!stored) return false;
    if (stored.expiresAt <= this.clock.now()) {
      this.nonces.delete(params.nonce);
      return false;
    }
    if (stored.address !== address) return false;
    const expected = sipDigestResponse({
      username: params.username,
      password,
      realm: SIP_REALM,
      nonce: params.nonce,
      method,
      uri: params.uri,
      nc: params.nc,
      cnonce: params.cnonce,
    });
    const ok = sameHex(expected, params.response);
    if (ok) this.nonces.delete(params.nonce);
    return ok;
  }
}

/** Имя из `Authorization`, без остального заголовка — для сверки с учётной записью. */
export function digestUsername(authorization: string): string | null {
  return parseDigest(authorization)?.username ?? null;
}
