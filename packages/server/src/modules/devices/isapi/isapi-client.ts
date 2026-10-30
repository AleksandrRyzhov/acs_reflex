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
  stripQuery,
  type IsapiErrorClass,
  type IsapiErrorKind,
} from './isapi-errors';
import { multipartBoundary } from './multipart';
import { isSuccessStatus, jsonResponseStatus, xmlResponseStatus, type ResponseStatus } from './response-status';
import { XmlError, parseXml, type XmlElement } from './xml';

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
    // Answers when a card is presented, or 404 deviceError when its ~16.8 s
    // window runs out (recon В22): past 20 s the silence is the line.
    captureCard: 20_000,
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
    private readonly parsedXml: XmlElement | undefined,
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

  /**
   * Root element of the XML body; `badResponse` when the device answered
   * something else or the XML is broken (DOCTYPE, bad entity, over limits).
   * The tree keeps unknown elements, so it can be changed and sent back
   * whole (read-modify-write, plan «Настройки»).
   */
  xml(): XmlElement {
    if (this.format !== 'xml' || this.parsedXml === undefined) {
      throw new IsapiError({ kind: 'badResponse', errorClass: 'device', method: this.method, path: this.path, httpStatus: this.httpStatus });
    }
    return this.parsedXml;
  }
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

/**
 * "The device refused our password" — one per DEVICE, shared by all its
 * clients (the request queue and the event stream). Each refusal counts
 * toward the device's IP lock (Hikvision: ~30 min after 3–5 failures, the
 * threshold differs by firmware), so a refusal on one channel must stop the
 * others too, or every channel spends its own attempt.
 *
 * A refusal stops at once, without an automatic second attempt: the only
 * 401 that is not about the password is the one WITHOUT a challenge (expired
 * nonce), and it never gets here. Two automatic attempts plus the
 * operator's "retry" would already reach a lock threshold of 3.
 */
export class IsapiAuthGuard {
  private refused = false;

  get stopped(): boolean {
    return this.refused;
  }

  refuse(): void {
    this.refused = true;
  }

  /** New password or the operator's "retry": exactly one more attempt. */
  resume(): void {
    this.refused = false;
  }
}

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
  /** Shared by every client of one device; a client of its own by default. */
  authGuard?: IsapiAuthGuard;
  /** Told the outcome of every request and stream opening — the device's diagnostics (step 125). */
  onExchange?: (exchange: IsapiExchange) => void;
};

/**
 * One finished exchange as the diagnostics see it: what an IsapiError already
 * carries and the time it took — never a body, a header or the query string.
 */
export type IsapiExchange = {
  method: IsapiMethod;
  /** Path without query. */
  path: string;
  /** From the first byte sent to the answer read (handshake included); for a stream — to its opening. */
  ms: number;
  error: IsapiError | null;
};

/**
 * 401 without a challenge in one request before giving up with the transient
 * `authExpired`: the cached nonce, then a fresh one that died on the way
 * (a slow upload). A third in a row means the device refuses every nonce —
 * DeviceLane retries later instead of this loop spinning.
 */
const MAX_EXPIRED_REFUSALS = 2;

export class IsapiClient {
  private static readonly logger = new Logger('Isapi');

  private readonly settings: IsapiTransportSettings;
  private readonly context: DigestContext;
  private readonly label: string;
  private readonly authGuard: IsapiAuthGuard;
  private readonly onExchange: ((exchange: IsapiExchange) => void) | undefined;
  private credentials: DigestCredentials;

  constructor(
    private readonly endpoint: IsapiEndpoint,
    credentials: DigestCredentials,
    options: IsapiClientOptions,
  ) {
    this.credentials = credentials;
    this.settings = options.settings ?? DEFAULT_ISAPI_TRANSPORT_SETTINGS;
    this.context = options.context ?? new DigestContext();
    this.label = options.label;
    this.authGuard = options.authGuard ?? new IsapiAuthGuard();
    this.onExchange = options.onExchange;
  }

  /**
   * `true` after the device refused our credentials on a fresh challenge
   * (here or on another client sharing the guard). No request goes out until
   * the operator changes the password (`setCredentials`) or presses retry
   * (`resumeAfterAuthFailure`) — see IsapiAuthGuard.
   */
  get authStopped(): boolean {
    return this.authGuard.stopped;
  }

  /** Other clients of the device need the new password too — the caller sets it on each. */
  setCredentials(credentials: DigestCredentials): void {
    this.credentials = credentials;
    this.context.forget();
    this.authGuard.resume();
  }

  resumeAfterAuthFailure(): void {
    this.context.forget();
    this.authGuard.resume();
  }

  async request(request: IsapiRequest): Promise<IsapiResponse> {
    const timeoutSignal = AbortSignal.timeout(this.settings.timeoutsMs[request.timeout ?? 'request']);
    return this.observed(request, () =>
      this.exchange(request, timeoutSignal, (res) => this.finish(request, stripQuery(request.path), res, timeoutSignal)),
    );
  }

  /**
   * Opens a long-lived multipart answer — the event stream (`subscribeEvent`,
   * step 101). The digest handshake is the one of `request`; the timeout
   * class bounds only the opening (handshake and headers): the stream then
   * lives until the device or `request.signal` cuts it, and its silence is
   * the caller's watchdog, not a timeout here.
   *
   * An answer that is not a multipart stream is read like a normal one: a
   * ResponseStatus error (a refusal) is thrown as such, anything else is
   * `badResponse`.
   */
  async openStream(request: IsapiRequest): Promise<IsapiStream> {
    const opening = new AbortController();
    const timer = setTimeout(() => opening.abort(), this.settings.timeoutsMs[request.timeout ?? 'request']);
    const safePath = stripQuery(request.path);
    try {
      return await this.observed(request, () => this.exchange(request, opening.signal, async (res) => {
        const contentType = res.headers.get('content-type') ?? '';
        const boundary = multipartBoundary(contentType);
        // By the header, not by the first byte: a stream has no first byte
        // until the device has something to say. The terminal labels its
        // stream right (recon В5).
        if (res.status === 200 && boundary !== undefined && /^\s*multipart\//i.test(contentType)) {
          return new IsapiStream(request.method, safePath, boundary, res.body, request.signal);
        }
        await this.finish(request, safePath, res, opening.signal);
        throw new IsapiError({ kind: 'badResponse', errorClass: 'device', method: request.method, path: safePath, httpStatus: res.status });
      }));
    } finally {
      // Opened (or failed): from here on only `request.signal` cuts the stream.
      clearTimeout(timer);
    }
  }

  /** Runs one exchange and tells `onExchange` how it ended. Other errors than IsapiError are bugs, not the device's — not reported. */
  private async observed<T>(request: IsapiRequest, run: () => Promise<T>): Promise<T> {
    const observer = this.onExchange;
    if (!observer) return run();
    const started = performance.now();
    const report = (error: IsapiError | null) =>
      observer({ method: request.method, path: stripQuery(request.path), ms: Math.round(performance.now() - started), error });
    try {
      const result = await run();
      report(null);
      return result;
    } catch (error) {
      if (error instanceof IsapiError) report(error);
      throw error;
    }
  }

  /**
   * One exchange with the digest handshake and the 401 rules (ADR-0012);
   * `accept` takes the first answer that is not a 401. `timeoutSignal` is
   * what "timeout" means for this exchange: a transport failure after it
   * fired is `timeout`, not `network`.
   */
  private async exchange<T>(
    request: IsapiRequest,
    timeoutSignal: AbortSignal,
    accept: (res: Response) => Promise<T>,
  ): Promise<T> {
    const safePath = stripQuery(request.path);
    const fail = (kind: IsapiErrorKind, errorClass: IsapiErrorClass, extra: { httpStatus?: number } = {}) =>
      new IsapiError({ kind, errorClass, method: request.method, path: safePath, ...extra });

    if (this.authGuard.stopped) throw fail('authStopped', 'device');

    // Encoded once: the same bytes are re-sent after a 401.
    const body = typeof request.body === 'string' ? new TextEncoder().encode(request.body) : request.body;
    const bigBody = body !== undefined && body.byteLength > this.settings.prefetchNonceAboveBytes;
    const signal = request.signal ? AbortSignal.any([timeoutSignal, request.signal]) : timeoutSignal;
    const started = performance.now();

    // `fresh` — the cached challenge came from a 401 of THIS exchange, so a
    // refusal WITH a challenge on it is about the password.
    let fresh = false;
    let expiredRefusals = 0;
    // Bound for the stale=true ping-pong; the other paths return or throw sooner.
    for (let attempt = 0; attempt < 6; attempt++) {
      let challenge = this.context.usable(this.settings.nonceMaxAgeMs);
      if (!challenge) fresh = false;
      if (!challenge && bigBody) {
        // A photo is not sent unsigned just to collect a challenge.
        fresh = await this.prefetchNonce(request, signal, timeoutSignal);
        challenge = this.context.usable(this.settings.nonceMaxAgeMs);
      }
      const headers: Record<string, string> = {};
      if (request.contentType) headers['Content-Type'] = request.contentType;
      if (challenge) headers.Authorization = this.context.authorize(this.credentials, request.method, request.path);

      const res = await this.send(request, request.path, headers, body, signal, timeoutSignal);
      if (res.status !== 401) {
        try {
          return await accept(res);
        } finally {
          this.debugLine(request.method, safePath, res.status, started);
        }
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
      if (!res.headers.has('www-authenticate')) {
        // F-KD-3323PMC: an expired nonce gets 401 WITHOUT WWW-Authenticate,
        // and a wrong password always comes with a challenge (ADR-0011, п. 1).
        // So this is never "wrong password" — even on a nonce fresh from this
        // exchange: it could expire on the way (a slow upload, a busy device).
        // Handshake again; does not count toward the lock.
        this.context.forget();
        fresh = false;
        expiredRefusals += 1;
        if (expiredRefusals > MAX_EXPIRED_REFUSALS) {
          this.debugLine(request.method, safePath, 401, started);
          throw fail('authExpired', 'transient', { httpStatus: 401 });
        }
        continue;
      }
      if (fresh) {
        // Refused WITH a challenge on a nonce received moments ago in this
        // same exchange: the login or password is wrong. Stop every client of
        // the device — no automatic retries (IsapiAuthGuard).
        this.context.forget();
        this.authGuard.refuse();
        this.debugLine(request.method, safePath, 401, started);
        throw fail('authFailed', 'device', { httpStatus: 401 });
      }
      if (offered) {
        // Cached nonce refused with a new challenge (stale=true or not): one
        // retry with that challenge — not an error.
        this.context.remember(offered);
        fresh = true;
      } else {
        // A challenge we cannot use (Basic, unknown algorithm) after our
        // signature was accepted before: handshake again from scratch.
        this.context.forget();
        fresh = false;
      }
    }
    throw fail('authProtocol', 'device', { httpStatus: 401 });
  }

  /**
   * Collects a fresh challenge with an unauthenticated GET before a big
   * upload. `true` — a challenge was received: it is fresh for this exchange,
   * so a refusal of the upload signed with it is one wrong-password attempt,
   * not a reason to send the photo again.
   */
  private async prefetchNonce(request: IsapiRequest, signal: AbortSignal, timeoutSignal: AbortSignal): Promise<boolean> {
    const res = await this.send(request, NONCE_PREFETCH_PATH, {}, undefined, signal, timeoutSignal, 'GET');
    await discard(res);
    const offered = res.status === 401 ? parseDigestChallenge(res.headers.get('www-authenticate')) : null;
    // No challenge — the main request will do the handshake itself.
    if (offered) this.context.remember(offered);
    return offered !== null;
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
    let parsedXml: XmlElement | undefined;
    let status: ResponseStatus | null = null;
    if (format === 'json') {
      try {
        parsedJson = JSON.parse(new TextDecoder().decode(body));
      } catch {
        parsedJson = undefined;
      }
      status = jsonResponseStatus(parsedJson);
    } else if (format === 'xml') {
      // Parsed once here: the status check needs it anyway, and `xml()` hands
      // the same tree to the caller. Broken XML carries no status — the HTTP
      // code decides, and `xml()` reports `badResponse` if the caller wants it.
      try {
        parsedXml = parseXml(body, { maxBytes: limit });
      } catch (error) {
        if (!(error instanceof XmlError)) throw error;
      }
      status = parsedXml ? xmlResponseStatus(parsedXml) : null;
    }

    if (status && !isSuccessStatus(status)) {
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
    return new IsapiResponse(method, path, res.status, res.headers, body, format, status?.statusCode === 7, parsedJson, parsedXml);
  }

  private debugLine(method: string, path: string, status: number, started: number): void {
    if (!this.settings.debug) return;
    IsapiClient.logger.log(`${this.label} ${method} ${path} → ${status} (${Math.round(performance.now() - started)} ms)`);
  }
}

/**
 * An open multipart answer (the event stream). Bytes only: parts are the
 * caller's (`readMultipart`), so that nothing here holds a device body.
 */
export class IsapiStream {
  constructor(
    readonly method: IsapiMethod,
    /** Path without query — safe for logs. */
    readonly path: string,
    readonly boundary: string,
    private readonly body: ReadableStream<Uint8Array> | null,
    private readonly signal: AbortSignal | undefined,
  ) {}

  /**
   * The bytes as they arrive; ends when the device closes the stream. A cut
   * connection is an `IsapiError` — `aborted` when it was `signal`, `network`
   * otherwise; the original error is not attached (it may quote the URL).
   * Leaving the loop early releases the connection.
   */
  async *chunks(): AsyncGenerator<Uint8Array, void, undefined> {
    if (!this.body) return;
    const reader = this.body.getReader();
    try {
      for (;;) {
        let result: Awaited<ReturnType<typeof reader.read>>;
        try {
          result = await reader.read();
        } catch {
          const kind = this.signal?.aborted ? 'aborted' : 'network';
          throw new IsapiError({ kind, errorClass: 'transient', method: this.method, path: this.path });
        }
        if (result.done) return;
        yield result.value;
      }
    } finally {
      await reader.cancel().catch(() => undefined);
    }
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
