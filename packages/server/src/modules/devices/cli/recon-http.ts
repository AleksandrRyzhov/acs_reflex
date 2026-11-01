/**
 * Minimal ISAPI HTTP client for the reconnaissance CLI (step 85).
 *
 * Throwaway on purpose: the production transport is step 86 (`isapi/digest.ts`,
 * `isapi/isapi-client.ts`). This one exists to *observe* the terminal — it
 * exposes knobs the production client must never have (reusing a stale nonce,
 * forcing a fresh challenge, fixed `nc`) so the recon can measure behaviour.
 *
 * Never logs bodies, the Authorization header or the password.
 */
import { createHash, randomBytes } from 'node:crypto';

export type DigestChallenge = {
  realm: string;
  nonce: string;
  qop: string | undefined;
  algorithm: 'MD5' | 'SHA-256';
  opaque: string | undefined;
  stale: boolean;
  /** Raw header, kept for the recon report (contains no secret). */
  raw: string;
};

export type ReconTarget = {
  scheme: 'http' | 'https';
  host: string;
  port: number | undefined;
  login: string;
  password: string;
  /** Extra `fetch` options (pinned TLS for the HTTPS check). */
  tls?: Record<string, unknown>;
};

export type ReconResponse = {
  status: number;
  headers: Headers;
  body: Uint8Array;
  text: string;
  /** How many 401 round trips the request needed (0 — cached nonce accepted). */
  challenges: number;
  elapsedMs: number;
};

export function parseChallenge(header: string): DigestChallenge | null {
  const match = /^\s*Digest\s+(.*)$/i.exec(header);
  if (!match?.[1]) return null;
  const params = new Map<string, string>();
  // key="quoted, maybe with commas" | key=token
  const re = /([a-zA-Z0-9_-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s,]+))/g;
  for (const m of match[1].matchAll(re)) {
    params.set(m[1]!.toLowerCase(), m[2] ?? m[3] ?? '');
  }
  const realm = params.get('realm');
  const nonce = params.get('nonce');
  if (realm === undefined || nonce === undefined) return null;
  const algorithm = (params.get('algorithm') ?? 'MD5').toUpperCase() === 'SHA-256' ? 'SHA-256' : 'MD5';
  return {
    realm,
    nonce,
    qop: params.get('qop'),
    algorithm,
    opaque: params.get('opaque'),
    stale: params.get('stale')?.toLowerCase() === 'true',
    raw: header,
  };
}

function hash(algorithm: DigestChallenge['algorithm'], value: string): string {
  return createHash(algorithm === 'SHA-256' ? 'sha256' : 'md5')
    .update(value)
    .digest('hex');
}

/** RFC 7616 response for qop=auth (or the legacy RFC 2069 form without qop). */
export function digestAuthorization(
  challenge: DigestChallenge,
  login: string,
  password: string,
  method: string,
  uri: string,
  nc: number,
  cnonce: string,
): string {
  const ha1 = hash(challenge.algorithm, `${login}:${challenge.realm}:${password}`);
  const ha2 = hash(challenge.algorithm, `${method}:${uri}`);
  const ncHex = nc.toString(16).padStart(8, '0');
  const useQop = challenge.qop?.split(',').some((q) => q.trim() === 'auth') ?? false;
  const response = useQop
    ? hash(challenge.algorithm, `${ha1}:${challenge.nonce}:${ncHex}:${cnonce}:auth:${ha2}`)
    : hash(challenge.algorithm, `${ha1}:${challenge.nonce}:${ha2}`);
  const parts = [
    `username="${login}"`,
    `realm="${challenge.realm}"`,
    `nonce="${challenge.nonce}"`,
    `uri="${uri}"`,
    `algorithm=${challenge.algorithm}`,
    `response="${response}"`,
  ];
  if (useQop) parts.push('qop=auth', `nc=${ncHex}`, `cnonce="${cnonce}"`);
  if (challenge.opaque !== undefined) parts.push(`opaque="${challenge.opaque}"`);
  return `Digest ${parts.join(', ')}`;
}

/**
 * One nonce context: challenge + nc counter. The production client keeps
 * separate contexts for the queue and the event stream (stage2 plan, «Транспорт»);
 * the recon creates as many as an experiment needs.
 */
export class DigestContext {
  challenge: DigestChallenge | null = null;
  nc = 0;
  /** performance.now() when the challenge was received. */
  issuedAt = 0;
  /** Every challenge header seen — the recon report records their shape. */
  readonly seen: DigestChallenge[] = [];

  remember(challenge: DigestChallenge): void {
    this.challenge = challenge;
    this.issuedAt = performance.now();
    this.nc = 0;
    this.seen.push(challenge);
  }
}

export type Refusal = {
  path: string;
  hadCredentials: boolean;
  challenge: string | null;
  body: string;
};

export class AuthRefusedError extends Error {
  constructor(readonly refusal: Refusal) {
    super(`terminal refused credentials on ${refusal.path} — stopping to avoid an IP lock`);
  }
}

export class ReconClient {
  /** 401s that survived the retry — each may count as a failed login on the terminal. */
  readonly refusals: Refusal[] = [];
  /** Cached nonces refused as expired (401 without a challenge). */
  expiredNonces = 0;
  /** Older nonces are not used pre-emptively (they live ~3 s on this terminal). */
  maxNonceAgeMs = 2500;
  /** Off only for experiments that deliberately provoke a refusal. */
  stopOnRefusal = true;

  constructor(readonly target: ReconTarget) {}

  get origin(): string {
    const port = this.target.port === undefined ? '' : `:${this.target.port}`;
    return `${this.target.scheme}://${this.target.host}${port}`;
  }

  /**
   * Performs the request with digest auth. With a cached challenge it tries
   * pre-emptive auth first (that is what measures nonce lifetime); on 401 it
   * retries once with the fresh challenge. A second 401 is returned as is —
   * the recon must never loop on bad credentials (the terminal locks the IP).
   */
  async request(
    method: string,
    path: string,
    options: {
      body?: Uint8Array | string;
      contentType?: string;
      context?: DigestContext;
      timeoutMs?: number;
      signal?: AbortSignal;
      /** Return the streaming Response instead of reading the body. */
      stream?: false;
    } = {},
  ): Promise<ReconResponse> {
    const response = await this.send(method, path, options);
    const started = response.started;
    const body = new Uint8Array(await response.res.arrayBuffer());
    return {
      status: response.res.status,
      headers: response.res.headers,
      body,
      text: new TextDecoder().decode(body),
      challenges: response.challenges,
      elapsedMs: Math.round(performance.now() - started),
    };
  }

  /** Same as `request`, but hands back the live Response for streams. */
  async openStream(
    method: string,
    path: string,
    context: DigestContext,
    signal: AbortSignal,
    body?: { data: string; contentType: string },
  ): Promise<{ res: Response; challenges: number }> {
    const { res, challenges } = await this.send(method, path, {
      context,
      signal,
      timeoutMs: 0,
      body: body?.data,
      contentType: body?.contentType,
    });
    return { res, challenges };
  }

  private async send(
    method: string,
    path: string,
    options: {
      body?: Uint8Array | string;
      contentType?: string;
      context?: DigestContext;
      timeoutMs?: number;
      signal?: AbortSignal;
    },
  ): Promise<{ res: Response; challenges: number; started: number }> {
    const context = options.context ?? new DigestContext();
    const body =
      typeof options.body === 'string' ? new TextEncoder().encode(options.body) : options.body;
    const started = performance.now();
    let challenges = 0;

    // F-KD-3323PMC V4.48.40: a nonce lives ~3 s from issue (use does not extend
    // it), and an expired one gets 401 WITHOUT WWW-Authenticate — no stale=true.
    // So: pre-emptive auth only on a young nonce; a challenge-less 401 on a
    // cached nonce means "expired, handshake again", not "wrong password".
    if (context.challenge && performance.now() - context.issuedAt > this.maxNonceAgeMs) {
      context.challenge = null;
    }
    let freshChallenge = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      const headers: Record<string, string> = {};
      if (options.contentType) headers['Content-Type'] = options.contentType;
      const sentCredentials = context.challenge !== null;
      if (context.challenge) {
        context.nc += 1;
        headers.Authorization = digestAuthorization(
          context.challenge,
          this.target.login,
          this.target.password,
          method,
          path,
          context.nc,
          randomBytes(8).toString('hex'),
        );
      }
      const signals: AbortSignal[] = [];
      if (options.signal) signals.push(options.signal);
      const timeoutMs = options.timeoutMs ?? 15_000;
      if (timeoutMs > 0) signals.push(AbortSignal.timeout(timeoutMs));
      const res = await fetch(this.origin + path, {
        method,
        headers,
        body,
        signal: signals.length > 0 ? AbortSignal.any(signals) : undefined,
        redirect: 'manual',
        ...(this.target.tls ? { tls: this.target.tls } : {}),
      } as RequestInit);

      if (res.status !== 401) return { res, challenges, started };
      const challenge = parseChallenge(res.headers.get('www-authenticate') ?? '');
      if (sentCredentials && !freshChallenge && !challenge) {
        // Cached nonce expired — drop it, next attempt starts the handshake.
        await res.arrayBuffer().catch(() => undefined);
        this.expiredNonces += 1;
        context.challenge = null;
        continue;
      }
      // A cached nonce can also be refused WITH a new challenge (step 220: an AcsEvent
      // poll every 2 s hit it) — one retry on that fresh challenge, a second refusal is real.
      if ((!sentCredentials || !freshChallenge) && challenge) {
        await res.arrayBuffer().catch(() => undefined);
        challenges += 1;
        freshChallenge = true;
        context.remember(challenge);
        continue;
      }
      // Credentials sent on a fresh challenge and refused — the real
      // "wrong password" (or anything unexpected). Body carries no secret.
      const text = await res.text();
      const refusal = { path, hadCredentials: sentCredentials, challenge: res.headers.get('www-authenticate'), body: text };
      this.refusals.push(refusal);
      // Stop at once: a device that refuses a fresh handshake must not get more
      // attempts (Hikvision locks the IP after ~5 failures, per the plan).
      if (this.stopOnRefusal) throw new AuthRefusedError(refusal);
      return { res: new Response(text, { status: res.status, headers: res.headers }), challenges, started };
    }
    throw new Error('digest: no success after 3 attempts');
  }
}
