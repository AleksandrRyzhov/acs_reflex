/**
 * HTTP client for one ISAPI device (stage2 plan, «Транспорт ISAPI»; ADR-0012).
 *
 * Owns the digest handshake and turns every failure into an `IsapiError` with
 * a class the runtime can act on. It does not queue, retry on its own or log
 * bodies: ordering and backoff belong to DeviceLane (step 93), and bodies,
 * the `Authorization` header and the password never leave this file.
 */
import { Logger } from '@nestjs/common';
import { DigestContext, parseDigestChallenge, type DigestCredentials } from './digest';
import {
  IsapiError,
  classifyHttpStatus,
  classifyResponseStatus,
  safeErrorMsg,
  stripQuery,
  type IsapiErrorClass,
  type IsapiErrorKind,
} from './isapi-errors';

/**
 * Timeout classes. Bun's `fetch` has no separate connect timeout, so each
 * class bounds the whole exchange (handshake included); `probe` is the short
 * one for "is the device there" checks, playing the plan's "connect 5 s".
 */
export type IsapiTimeoutClass = 'probe' | 'request' | 'upload' | 'captureFace' | 'captureCard';

export type IsapiTransportSettings = {
  timeoutsMs: Readonly<Record<IsapiTimeoutClass, number>>;
  /** Default response size limit; a request may lower or raise it. */
  maxResponseBytes: number;
  /** Pre-emptive auth only on a nonce younger than this (ADR-0011, п. 1). */
  nonceMaxAgeMs: number;
  /** Bodies above this size get a fresh nonce by a cheap GET first. */
  prefetchNonceAboveBytes: number;
  /** DEVICE_DEBUG: log one line per request — method, path without query, status. */
  debug: boolean;
};

/** DI token of the transport settings — tests and other firmware may override them. */
export const ISAPI_TRANSPORT_SETTINGS = Symbol('ISAPI_TRANSPORT_SETTINGS');

export const DEFAULT_ISAPI_TRANSPORT_SETTINGS: IsapiTransportSettings = {
  timeoutsMs: {
    probe: 5_000,
    request: 10_000,
    upload: 30_000,
    // The terminal holds the request while waiting for a face (~15 s window,
    // then 400 captureTimeout) — ADR-0011, п. 21.
    captureFace: 20_000,
    // Answers when a card is presented; the upper bound was not measured.
    captureCard: 30_000,
  },
  // The largest thing we read is a capabilities XML or a search page (tens of
  // KB); a captured face is ~11 KB. 2 MB is far above both and still bounded.
  maxResponseBytes: 2 * 1024 * 1024,
  // F-KD-3323PMC: a nonce lives ~3 s from issue; 2.5 s leaves room for the
  // request to reach the device.
  nonceMaxAgeMs: 2_500,
  // A face photo is 10–100 KB: without a fresh nonce it would be sent twice
  // (once to collect the 401). A search body is well under this.
  prefetchNonceAboveBytes: 16 * 1024,
  debug: false,
};

/**
 * How to reach the device. HTTPS either pins the certificate captured at
 * acceptance (`tls.ca` + skipping only the hostname check — the terminal's
 * certificate has CN=tmp_comm.cert and no SAN; recon В13) or, when
 * `pinnedCertificatePem` is `null`, explicitly does not verify it — the
 * "HTTPS without verification" mode of the plan, used for the first probe.
 */
export type IsapiEndpoint =
  | { scheme: 'http'; host: string; port?: number }
  | { scheme: 'https'; host: string; port?: number; pinnedCertificatePem: string | null };

export type IsapiMethod = 'GET' | 'PUT' | 'POST' | 'DELETE';

export type IsapiRequest = {
  method: IsapiMethod;
  /** Path with query, e.g. `/ISAPI/AccessControl/UserInfo/Search?format=json`. */
  path: string;
  body?: Uint8Array | string;
  contentType?: string;
  timeout?: IsapiTimeoutClass;
  maxResponseBytes?: number;
  /** Cancels the request (server shutdown). */
  signal?: AbortSignal;
};

/** Detected from the first byte of the body: the device's Content-Type lies (ADR-0011, п. 2). */
export type IsapiBodyFormat = 'json' | 'xml' | 'other' | 'empty';

export class IsapiResponse {
  constructor(
    readonly method: IsapiMethod,
    /** Path without query — safe for logs. */
    readonly path: string,
    readonly httpStatus: number,
    readonly headers: Headers,
    readonly body: Uint8Array,
    readonly format: IsapiBodyFormat,
    /** ResponseStatus 7 «Reboot Required»: success, the device will reboot. */
    readonly rebootRequired: boolean,
    private readonly parsedJson: unknown,
  ) {}

  text(): string {
    return new TextDecoder().decode(this.body);
  }

  /** The parsed JSON body; `badResponse` when the device answered something else. */
  json<T = unknown>(): T {
    if (this.format !== 'json' || this.parsedJson === undefined) {
      throw new IsapiError({ kind: 'badResponse', errorClass: 'device', method: this.method, path: this.path, httpStatus: this.httpStatus });
    }
    return this.parsedJson as T;
  }
}

type ResponseStatus = {
  statusCode: number | undefined;
  subStatusCode: string | undefined;
  errorCode: number | undefined;
  errorMsg: string | undefined;
};

/** 1 OK, 7 Reboot Required; 8 Batch Operation is a success only as `allSuccess`. */
function isSuccessStatus(status: ResponseStatus): boolean {
  if (status.statusCode === 1 || status.statusCode === 7) return true;
  return status.statusCode === 8 && status.subStatusCode === 'allSuccess';
}

// Network errors that happen before the request could reach the device:
// retrying them is safe even for writes.
const NOT_SENT_CODES = new Set([
  'ConnectionRefused',
  'ECONNREFUSED',
  'FailedToOpenSocket',
  'ENOTFOUND',
  'EHOSTUNREACH',
  'ENETUNREACH',
]);

const TLS_CODE = /CERT|SSL|TLS|SIGNATURE|ISSUER/i;

const WRITE_METHODS: ReadonlySet<IsapiMethod> = new Set(['PUT', 'POST', 'DELETE']);

/** Cheap resource for collecting a fresh challenge before a big upload. */
const NONCE_PREFETCH_PATH = '/ISAPI/System/deviceInfo';

export type IsapiClientOptions = {
  /** Label for debug lines (device id); never the address with credentials. */
  label: string;
  settings?: IsapiTransportSettings;
  /**
   * Nonce context of this channel. The request queue and the event stream use
   * separate clients or contexts — see DigestContext. Requests sharing one
   * context are expected to go one at a time (DeviceLane).
   */
  context?: DigestContext;
};

export class IsapiClient {
  private static readonly logger = new Logger('Isapi');

  private readonly settings: IsapiTransportSettings;
  private readonly context: DigestContext;
  private readonly label: string;
  private credentials: DigestCredentials;
  private stopped = false;

  constructor(
    private readonly endpoint: IsapiEndpoint,
    credentials: DigestCredentials,
    options: IsapiClientOptions,
  ) {
    this.credentials = credentials;
    this.settings = options.settings ?? DEFAULT_ISAPI_TRANSPORT_SETTINGS;
    this.context = options.context ?? new DigestContext();
    this.label = options.label;
  }

  /**
   * `true` after the device refused our credentials on a fresh challenge.
   * No request goes out until the operator changes the password
   * (`setCredentials`) or presses retry (`resumeAfterAuthFailure`):
   * Hikvision locks the client IP for ~30 min after ~5 failures.
   */
  get authStopped(): boolean {
    return this.stopped;
  }

  setCredentials(credentials: DigestCredentials): void {
    this.credentials = credentials;
    this.context.forget();
    this.stopped = false;
  }

  resumeAfterAuthFailure(): void {
    this.context.forget();
    this.stopped = false;
  }

  async request(request: IsapiRequest): Promise<IsapiResponse> {
    const safePath = stripQuery(request.path);
    const fail = (kind: IsapiErrorKind, errorClass: IsapiErrorClass, extra: Partial<ResponseStatus> & { httpStatus?: number } = {}) =>
      new IsapiError({ kind, errorClass, method: request.method, path: safePath, ...extra });

    if (this.stopped) throw fail('authStopped', 'device');

    // Encoded once: the same bytes are re-sent after a 401.
    const body = typeof request.body === 'string' ? new TextEncoder().encode(request.body) : request.body;
    const timeoutSignal = AbortSignal.timeout(this.settings.timeoutsMs[request.timeout ?? 'request']);
    const signal = request.signal ? AbortSignal.any([timeoutSignal, request.signal]) : timeoutSignal;
    const started = performance.now();

    if (body && body.byteLength > this.settings.prefetchNonceAboveBytes && !this.context.usable(this.settings.nonceMaxAgeMs)) {
      await this.prefetchNonce(request, signal, timeoutSignal);
    }

    // At most: cached nonce refused → unauthenticated handshake → fresh nonce.
    // `fresh` — the cached challenge came from a 401 of THIS exchange.
    let fresh = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      const challenge = this.context.usable(this.settings.nonceMaxAgeMs);
      if (!challenge) fresh = false;
      const headers: Record<string, string> = {};
      if (request.contentType) headers['Content-Type'] = request.contentType;
      if (challenge) headers.Authorization = this.context.authorize(this.credentials, request.method, request.path);

      const res = await this.send(request, request.path, headers, body, signal, timeoutSignal);
      if (res.status !== 401) {
        const response = await this.finish(request, safePath, res, timeoutSignal);
        this.debugLine(request.method, safePath, response.httpStatus, started);
        return response;
      }

      await discard(res);
      const offered = parseDigestChallenge(res.headers.get('www-authenticate'));
      if (!challenge) {
        // Handshake: no usable Digest offered (Basic only, unknown algorithm) —
        // credentials are never sent then.
        if (!offered) throw fail('authProtocol', 'device', { httpStatus: 401 });
        this.context.remember(offered);
        fresh = true;
        continue;
      }
      if (fresh) {
        // Refused on a challenge received moments ago in this same exchange:
        // the login or password is wrong. Stop — no automatic retries.
        this.context.forget();
        this.stopped = true;
        this.debugLine(request.method, safePath, 401, started);
        throw fail('authFailed', 'device', { httpStatus: 401 });
      }
      if (offered) {
        // Cached nonce refused with a new challenge (stale=true or not): one
        // retry with that challenge — not an error.
        this.context.remember(offered);
        fresh = true;
      } else {
        // F-KD-3323PMC: an expired nonce gets 401 WITHOUT WWW-Authenticate.
        // Handshake again; this is not "wrong password" (ADR-0011, п. 1).
        this.context.forget();
      }
    }
    throw fail('authProtocol', 'device', { httpStatus: 401 });
  }

  /** Collects a fresh challenge with an unauthenticated GET before a big upload. */
  private async prefetchNonce(request: IsapiRequest, signal: AbortSignal, timeoutSignal: AbortSignal): Promise<void> {
    const res = await this.send(request, NONCE_PREFETCH_PATH, {}, undefined, signal, timeoutSignal, 'GET');
    await discard(res);
    const offered = res.status === 401 ? parseDigestChallenge(res.headers.get('www-authenticate')) : null;
    // No challenge — the main request will do the handshake itself.
    if (offered) this.context.remember(offered);
  }

  private origin(): string {
    const host = this.endpoint.host.includes(':') ? `[${this.endpoint.host}]` : this.endpoint.host;
    const port = this.endpoint.port === undefined ? '' : `:${this.endpoint.port}`;
    return `${this.endpoint.scheme}://${host}${port}`;
  }

  private tlsOptions(): Record<string, unknown> | undefined {
    if (this.endpoint.scheme !== 'https') return undefined;
    const pem = this.endpoint.pinnedCertificatePem;
    // Bun calls checkServerIdentity only after the chain check, so pinning is
    // `ca: [pinned]`; the hostname check is skipped because the device
    // certificate carries no SAN for its IP (recon В13).
    if (pem !== null) return { ca: [pem], checkServerIdentity: () => undefined };
    return { rejectUnauthorized: false };
  }

  private async send(
    request: IsapiRequest,
    path: string,
    headers: Record<string, string>,
    body: Uint8Array | undefined,
    signal: AbortSignal,
    timeoutSignal: AbortSignal,
    method: IsapiMethod = request.method,
  ): Promise<Response> {
    const tls = this.tlsOptions();
    try {
      return await fetch(this.origin() + path, {
        method,
        headers,
        body,
        signal,
        redirect: 'manual',
        ...(tls ? { tls } : {}),
      } as RequestInit);
    } catch (error) {
      throw this.transportError(request, error, timeoutSignal);
    }
  }

  /**
   * Maps a fetch failure to a class. The original error is not attached: its
   * message may quote the full URL. A write that failed after it may have
   * reached the device is `unknownOutcome` — the caller repeats it (idempotent).
   */
  private transportError(request: IsapiRequest, error: unknown, timeoutSignal: AbortSignal): IsapiError {
    const path = stripQuery(request.path);
    const isWrite = WRITE_METHODS.has(request.method);
    const maybeSent: IsapiErrorClass = isWrite ? 'unknownOutcome' : 'transient';
    const { method } = request;
    if (timeoutSignal.aborted) return new IsapiError({ kind: 'timeout', errorClass: maybeSent, method, path });
    if (request.signal?.aborted) return new IsapiError({ kind: 'aborted', errorClass: maybeSent, method, path });
    const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
    if (TLS_CODE.test(code)) return new IsapiError({ kind: 'tls', errorClass: 'device', method, path });
    if (NOT_SENT_CODES.has(code)) return new IsapiError({ kind: 'network', errorClass: 'transient', method, path });
    return new IsapiError({ kind: 'network', errorClass: maybeSent, method, path });
  }

  /** Reads the body within limits and checks ResponseStatus even on HTTP 200. */
  private async finish(
    request: IsapiRequest,
    path: string,
    res: Response,
    timeoutSignal: AbortSignal,
  ): Promise<IsapiResponse> {
    const { method } = request;
    const limit = request.maxResponseBytes ?? this.settings.maxResponseBytes;
    let body: Uint8Array;
    try {
      body = await readLimited(res, limit);
    } catch (error) {
      if (error instanceof ResponseTooLarge) {
        throw new IsapiError({ kind: 'tooLarge', errorClass: 'device', method, path, httpStatus: res.status });
      }
      // Timeout or drop while reading the body — same classes as before headers.
      throw this.transportError(request, error, timeoutSignal);
    }

    const format = detectFormat(body);
    let parsedJson: unknown;
    let status: ResponseStatus | null = null;
    if (format === 'json') {
      try {
        parsedJson = JSON.parse(new TextDecoder().decode(body));
      } catch {
        parsedJson = undefined;
      }
      status = jsonResponseStatus(parsedJson);
    } else if (format === 'xml') {
      status = xmlResponseStatus(body);
    }

    if (status && status.statusCode !== undefined && !isSuccessStatus(status)) {
      throw new IsapiError({
        kind: 'status',
        errorClass: classifyResponseStatus(status.statusCode, status.subStatusCode),
        method,
        path,
        httpStatus: res.status,
        statusCode: status.statusCode,
        subStatusCode: status.subStatusCode,
        errorCode: status.errorCode,
        errorMsg: status.errorMsg,
      });
    }
    if (res.status < 200 || res.status >= 300) {
      throw new IsapiError({ kind: 'status', errorClass: classifyHttpStatus(res.status), method, path, httpStatus: res.status });
    }
    return new IsapiResponse(method, path, res.status, res.headers, body, format, status?.statusCode === 7, parsedJson);
  }

  private debugLine(method: string, path: string, status: number, started: number): void {
    if (!this.settings.debug) return;
    IsapiClient.logger.log(`${this.label} ${method} ${path} → ${status} (${Math.round(performance.now() - started)} ms)`);
  }
}

class ResponseTooLarge extends Error {}

async function discard(res: Response): Promise<void> {
  await res.body?.cancel().catch(() => undefined);
}

async function readLimited(res: Response, limit: number): Promise<Uint8Array> {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > limit) {
    await discard(res);
    throw new ResponseTooLarge();
  }
  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      throw new ResponseTooLarge();
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/** By the first non-whitespace byte, not by Content-Type (ADR-0011, п. 2). */
export function detectFormat(body: Uint8Array): IsapiBodyFormat {
  let i = 0;
  // Skip a UTF-8 BOM and whitespace.
  if (body[0] === 0xef && body[1] === 0xbb && body[2] === 0xbf) i = 3;
  while (i < body.length && (body[i] === 0x20 || body[i] === 0x09 || body[i] === 0x0a || body[i] === 0x0d)) i++;
  if (i >= body.length) return 'empty';
  const first = body[i];
  if (first === 0x7b /* { */ || first === 0x5b /* [ */) return 'json';
  if (first === 0x3c /* < */) return 'xml';
  return 'other';
}

function toNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) return Number(value);
  return undefined;
}

/** JSON ResponseStatus: `{ statusCode, statusString, subStatusCode, errorCode, errorMsg }` at the top level. */
function jsonResponseStatus(parsed: unknown): ResponseStatus | null {
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  const statusCode = toNumber(record.statusCode);
  if (statusCode === undefined) return null;
  return {
    statusCode,
    subStatusCode: typeof record.subStatusCode === 'string' ? record.subStatusCode : undefined,
    errorCode: toNumber(record.errorCode),
    errorMsg: safeErrorMsg(record.errorMsg),
  };
}

/**
 * XML ResponseStatus — only the flat `<ResponseStatus>` root the devices send.
 * Deliberately narrow: step 87 brings the real XML parser and replaces this.
 */
function xmlResponseStatus(body: Uint8Array): ResponseStatus | null {
  // A ResponseStatus is a few hundred bytes; do not decode big documents for it.
  const head = new TextDecoder().decode(body.subarray(0, 4096));
  if (!/^\s*(?:﻿)?(?:<\?xml[^>]*\?>\s*)?<ResponseStatus[\s>]/.test(head)) return null;
  const field = (name: string) => new RegExp(`<${name}>\\s*([^<]*?)\\s*</${name}>`).exec(head)?.[1];
  const statusCode = toNumber(field('statusCode'));
  if (statusCode === undefined) return null;
  return {
    statusCode,
    subStatusCode: field('subStatusCode') || undefined,
    errorCode: toNumber(field('errorCode')),
    errorMsg: safeErrorMsg(field('errorMsg')),
  };
}
