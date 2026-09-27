/**
 * HTTP Digest authentication (RFC 7616) for ISAPI devices.
 *
 * Only what terminals use: MD5 and SHA-256, `qop=auth` (plus the RFC 2069 form
 * without qop). Basic is never offered: it would put the device password on
 * the wire in the clear. `-sess` variants and `auth-int` are refused — no
 * ISAPI device asks for them, and supporting them untested is worse than a
 * clear "unsupported" at connect time.
 */
import { createHash, randomBytes } from 'node:crypto';

export type DigestAlgorithm = 'MD5' | 'SHA-256';

export type DigestChallenge = {
  realm: string;
  nonce: string;
  /** `true` when the server offered `qop=auth`; `false` — legacy RFC 2069 form. */
  qopAuth: boolean;
  algorithm: DigestAlgorithm;
  opaque: string | undefined;
  /** RFC 7616 §3.3: the nonce expired, the credentials themselves were accepted. */
  stale: boolean;
};

export type DigestCredentials = {
  login: string;
  password: string;
};

/**
 * Parses a `WWW-Authenticate` value. Returns `null` when there is no usable
 * Digest challenge (absent header, Basic only, unsupported algorithm or qop):
 * the caller must not send credentials then.
 *
 * F-KD-3323PMC sends: `Digest qop="auth", realm="DS-…", nonce="…",
 * stale="false", opaque="", domain="::"` — no `algorithm`, which means MD5.
 */
export function parseDigestChallenge(header: string | null): DigestChallenge | null {
  if (!header) return null;
  // Several challenges may share one header (`Basic realm="x", Digest …`):
  // take everything from the Digest scheme token on.
  const start = /(?:^|[\s,])Digest\s+/i.exec(header);
  if (!start) return null;
  const params = new Map<string, string>();
  const re = /([A-Za-z0-9_-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s,]+))/g;
  for (const m of header.slice(start.index + start[0].length).matchAll(re)) {
    const key = m[1]!.toLowerCase();
    // The next scheme's params start after its token; stop at a second scheme.
    if (params.has(key)) break;
    params.set(key, m[2] !== undefined ? m[2].replace(/\\(.)/g, '$1') : (m[3] ?? ''));
  }
  const realm = params.get('realm');
  const nonce = params.get('nonce');
  if (realm === undefined || !nonce) return null;

  const algorithmRaw = (params.get('algorithm') ?? 'MD5').toUpperCase();
  if (algorithmRaw !== 'MD5' && algorithmRaw !== 'SHA-256') return null;

  const qopRaw = params.get('qop');
  const qopOptions = qopRaw?.split(',').map((q) => q.trim().toLowerCase()) ?? [];
  const qopAuth = qopOptions.includes('auth');
  // qop offered, but only auth-int — we cannot answer it.
  if (qopRaw !== undefined && !qopAuth) return null;

  return {
    realm,
    nonce,
    qopAuth,
    algorithm: algorithmRaw,
    opaque: params.get('opaque'),
    stale: params.get('stale')?.toLowerCase() === 'true',
  };
}

function hash(algorithm: DigestAlgorithm, value: string): string {
  return createHash(algorithm === 'SHA-256' ? 'sha256' : 'md5')
    .update(value, 'utf8')
    .digest('hex');
}

export type DigestRequestParams = {
  method: string;
  /** Exact request-target as sent, query included: the device hashes it verbatim. */
  uri: string;
  nc: number;
  cnonce: string;
};

/** The `response` value of RFC 7616 §3.4.1. Exported for the test vectors. */
export function computeDigestResponse(
  challenge: DigestChallenge,
  credentials: DigestCredentials,
  request: DigestRequestParams,
): string {
  const { algorithm } = challenge;
  const ha1 = hash(algorithm, `${credentials.login}:${challenge.realm}:${credentials.password}`);
  const ha2 = hash(algorithm, `${request.method}:${request.uri}`);
  if (!challenge.qopAuth) return hash(algorithm, `${ha1}:${challenge.nonce}:${ha2}`);
  return hash(algorithm, `${ha1}:${challenge.nonce}:${formatNc(request.nc)}:${request.cnonce}:auth:${ha2}`);
}

function formatNc(nc: number): string {
  return nc.toString(16).padStart(8, '0');
}

/** Quoted-string per RFC 7230: escape `\` and `"`. */
function quote(value: string): string {
  return `"${value.replace(/[\\"]/g, '\\$&')}"`;
}

/** Full `Authorization` header value. Contains a hash of the password — never log it. */
export function buildDigestAuthorization(
  challenge: DigestChallenge,
  credentials: DigestCredentials,
  request: DigestRequestParams,
): string {
  const response = computeDigestResponse(challenge, credentials, request);
  const parts = [
    `username=${quote(credentials.login)}`,
    `realm=${quote(challenge.realm)}`,
    `nonce=${quote(challenge.nonce)}`,
    `uri=${quote(request.uri)}`,
    `algorithm=${challenge.algorithm}`,
    `response=${quote(response)}`,
  ];
  if (challenge.qopAuth) {
    parts.push('qop=auth', `nc=${formatNc(request.nc)}`, `cnonce=${quote(request.cnonce)}`);
  }
  if (challenge.opaque !== undefined) parts.push(`opaque=${quote(challenge.opaque)}`);
  return `Digest ${parts.join(', ')}`;
}

/**
 * One nonce context: the last challenge and its `nc` counter.
 *
 * Each channel to a device owns its own context — the request queue one, the
 * event stream another (stage2 plan, «Транспорт»): a shared nonce with
 * interleaved `nc` values gets refused by strict servers. F-KD-3323PMC does
 * not check `nc`, but other firmware may.
 */
export class DigestContext {
  private challenge: DigestChallenge | null = null;
  private nc = 0;
  private receivedAt = 0;

  constructor(private readonly now: () => number = () => performance.now()) {}

  /** Stores a challenge received in a 401. Resets `nc` (it is per nonce). */
  remember(challenge: DigestChallenge): void {
    this.challenge = challenge;
    this.nc = 0;
    this.receivedAt = this.now();
  }

  forget(): void {
    this.challenge = null;
    this.nc = 0;
  }

  /**
   * The cached challenge if it is young enough for pre-emptive auth.
   * F-KD-3323PMC: a nonce lives ~3 s from issue and use does not extend it
   * (ADR-0011, п. 1) — an older one would only cost a wasted round trip.
   */
  usable(maxAgeMs: number): DigestChallenge | null {
    if (this.challenge && this.now() - this.receivedAt > maxAgeMs) this.forget();
    return this.challenge;
  }

  /** Signs one request with the cached challenge, advancing `nc`. */
  authorize(credentials: DigestCredentials, method: string, uri: string): string {
    if (!this.challenge) throw new Error('DigestContext.authorize called without a challenge');
    this.nc += 1;
    return buildDigestAuthorization(this.challenge, credentials, {
      method,
      uri,
      nc: this.nc,
      cnonce: randomBytes(12).toString('base64url'),
    });
  }
}
