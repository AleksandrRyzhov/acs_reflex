import { X509Certificate } from 'node:crypto';
import { connect as connectTcp, type Socket } from 'node:net';
import { connect as connectTls } from 'node:tls';
import { DigestContext, parseDigestChallenge, type DigestCredentials } from '../../devices/isapi/digest';
import type { IsapiAuthGuard, IsapiEndpoint } from '../../devices/isapi/isapi-client';
import { IsapiError, stripQuery, type IsapiErrorKind } from '../../devices/isapi/isapi-errors';

/** Куда и с чем идёт звук: адрес и пароль ISAPI устройства, общий страж отказов пароля (ADR-0012). */
export interface TalkAudioTarget {
  readonly endpoint: IsapiEndpoint;
  readonly credentials: DigestCredentials;
  readonly authGuard: IsapiAuthGuard;
}

export interface TalkAudioSinkOptions {
  /** `Content-Length` — с запасом на весь разговор: больше этого звука не уйдёт. */
  readonly declaredBytes: number;
  /** Столько звука копится перед первой отправкой (разведка 173, Д5: 300 мс). */
  readonly prebufferBytes: number;
  /** Очередь затора не больше — сверх неё выбрасывается старое. */
  readonly maxQueuedBytes: number;
  readonly connectTimeoutMs: number;
}

/**
 * - `remote`     — терминал закрыл соединение;
 * - `refused`    — терминал ответил не 200 или `ResponseStatus` с ошибкой;
 * - `authFailed` — 401 с вызовом на подпись свежим nonce: пароль не тот;
 * - `error`      — ошибка сокета.
 */
export type TalkSinkCloseReason = 'remote' | 'refused' | 'authFailed' | 'error';

/** Дешёвый ресурс для свежего вызова digest — тот же, что у IsapiClient перед большой загрузкой. */
const CHALLENGE_PATH = '/ISAPI/System/deviceInfo';
/** Ответ терминала читается не больше этого: заголовки и `ResponseStatus`. */
const MAX_ANSWER_BYTES = 8 * 1024;

/**
 * Звук оператора на терминал (шаг 176, ADR-0033, п. 3, 5): **один долгий
 * `PUT …/audioData?sessionId=…` с `Content-Length`** (разведка 173, Д5).
 *
 * - Не `fetch`: с телом-потоком он шлёт `Transfer-Encoding: chunked`, а на
 *   такой запрос терминал не отвечает. Свой сокет — `node:net`/`node:tls`;
 *   длина объявляется с запасом, соединение обрывается раньше — терминал это
 *   переносит.
 * - Мимо `DeviceLane`, как поток событий: долгое соединение заняло бы очередь.
 *   Свой `DigestContext`: вызов берётся отдельным запросом без подписи прямо
 *   перед `PUT` (nonce живёт ~3 с).
 * - HTTPS — только к закреплённому сертификату: он сверяется до того, как
 *   уйдёт подпись (имя не проверяется — у сертификата терминала нет SAN, В13).
 * - Первые `prebufferBytes` копятся и уходят разом: без запаса терминал
 *   теряет ~0,1 с на первой секунде (Д5). Дальше — как приходит.
 * - Затор (сокет не принимает) — очередь не больше `maxQueuedBytes`, старое
 *   выбрасывается: опоздавший голос хуже пропавшего.
 * - Терминал отвечает `200` сразу и дальше читает тело; ответ не ждётся — он
 *   только проверяется, когда придёт.
 *
 * Звук, тело ответа, `Authorization` и пароль не логируются и не попадают в
 * ошибки: в `IsapiError` — метод и путь без запроса.
 */
export class TalkAudioSink {
  private readonly pending: Uint8Array[] = [];
  private pendingBytes = 0;
  private flowing = false;
  private congested = false;
  private sentBytes = 0;
  private answer = '';
  private finished = false;

  private constructor(
    private readonly socket: Socket,
    private readonly guard: IsapiAuthGuard,
    private readonly options: TalkAudioSinkOptions,
    private readonly onClosed: (reason: TalkSinkCloseReason) => void,
  ) {
    socket.on('drain', () => this.onDrain());
    socket.on('data', (chunk: Buffer) => this.onAnswer(chunk));
    socket.on('close', () => this.finish('remote'));
    socket.on('error', () => this.finish('error'));
  }

  /**
   * Подпись, соединение и заголовки `PUT`; звук — `write`. Не дождались
   * соединения или вызова digest — `IsapiError` (`network`, `timeout`, `tls`,
   * `authStopped`, `authProtocol`); `closed` тогда не зовётся.
   *
   * @param path `…/audioData?sessionId=…`
   * @param closed конец не по нашему `close()` — ровно один раз.
   */
  static async open(
    target: TalkAudioTarget,
    path: string,
    options: TalkAudioSinkOptions,
    closed: (reason: TalkSinkCloseReason) => void,
  ): Promise<TalkAudioSink> {
    const fail = (kind: IsapiErrorKind) =>
      new IsapiError({ kind, errorClass: kind === 'timeout' || kind === 'network' ? 'transient' : 'device', method: 'PUT', path: stripQuery(path) });
    if (target.authGuard.stopped) throw fail('authStopped');

    const context = new DigestContext();
    const challenge = parseDigestChallenge(await challengeOf(target.endpoint, options.connectTimeoutMs, fail));
    // Без Digest (только Basic) пароль не уходит — как у IsapiClient.
    if (challenge === null) throw fail('authProtocol');
    context.remember(challenge);
    const authorization = context.authorize(target.credentials, 'PUT', path);

    const socket = await connectSocket(target.endpoint, options.connectTimeoutMs, fail);
    socket.setNoDelay(true);
    // Обработчики — до первой записи: ошибка сокета без них уронила бы процесс.
    const sink = new TalkAudioSink(socket, target.authGuard, options, closed);
    socket.write(
      [
        `PUT ${path} HTTP/1.1`,
        `Host: ${hostHeader(target.endpoint)}`,
        `Authorization: ${authorization}`,
        'Content-Type: application/octet-stream',
        `Content-Length: ${options.declaredBytes}`,
        'Connection: close',
        '',
        '',
      ].join('\r\n'),
    );
    return sink;
  }

  /** Кусок µ-law. После закрытия и сверх объявленной длины — молча выбрасывается. */
  write(chunk: Uint8Array): void {
    if (this.finished || chunk.length === 0) return;
    this.pending.push(chunk);
    this.pendingBytes += chunk.length;
    if (!this.flowing) {
      if (this.pendingBytes < this.options.prebufferBytes) return;
      this.flowing = true;
    }
    if (this.congested) this.trimQueue();
    else this.flush();
  }

  /** Отправлено и ждёт в очереди — для тестов. */
  get state(): { sentBytes: number; queuedBytes: number } {
    return { sentBytes: this.sentBytes, queuedBytes: this.pendingBytes };
  }

  /** Наш конец разговора: соединение рвётся, `closed` не зовётся. */
  close(): void {
    if (this.finished) return;
    this.finished = true;
    this.socket.destroy();
  }

  private flush(): void {
    while (!this.congested && this.pending.length > 0) {
      const chunk = this.pending.shift()!;
      this.pendingBytes -= chunk.length;
      const room = this.options.declaredBytes - this.sentBytes;
      if (room <= 0) continue;
      const piece = chunk.length > room ? chunk.subarray(0, room) : chunk;
      this.sentBytes += piece.length;
      if (!this.socket.write(piece)) this.congested = true;
    }
  }

  private trimQueue(): void {
    while (this.pendingBytes > this.options.maxQueuedBytes && this.pending.length > 1) {
      this.pendingBytes -= this.pending.shift()!.length;
    }
  }

  private onDrain(): void {
    this.congested = false;
    if (this.flowing) this.flush();
  }

  /**
   * `HTTP/1.1 200 OK` без заголовков — терминал принял (Д5); `ResponseStatus`
   * с `statusCode` не 1 (застрявший сеанс — `invalidOperation`) или другой
   * статус — отказ. Читается только начало ответа, звука в нём нет.
   */
  private onAnswer(chunk: Buffer): void {
    if (this.finished || this.answer.length >= MAX_ANSWER_BYTES) return;
    this.answer += chunk.toString('latin1', 0, Math.min(chunk.length, MAX_ANSWER_BYTES - this.answer.length));
    const status = /^HTTP\/1\.[01] (\d{3})/.exec(this.answer);
    if (status === null) {
      if (this.answer.includes('\r\n')) this.finish('refused');
      return;
    }
    const headEnd = this.answer.indexOf('\r\n\r\n');
    if (status[1] === '200') {
      if (headEnd < 0) return;
      const body = this.answer.slice(headEnd + 4);
      const code = /<statusCode>\s*(\d+)\s*</.exec(body)?.[1] ?? /"statusCode"\s*:\s*(\d+)/.exec(body)?.[1];
      if (code !== undefined && code !== '1') this.finish('refused');
      return;
    }
    if (status[1] === '401') {
      if (headEnd < 0) return;
      // Подпись свежим вызовом отвергнута с новым вызовом — пароль не тот: стоп всем каналам устройства.
      if (/\r\nwww-authenticate:\s*digest/i.test(this.answer.slice(0, headEnd))) {
        this.guard.refuse();
        this.finish('authFailed');
        return;
      }
    }
    this.finish('refused');
  }

  private finish(reason: TalkSinkCloseReason): void {
    if (this.finished) return;
    this.finished = true;
    this.socket.destroy();
    this.onClosed(reason);
  }
}

/** `WWW-Authenticate` ответа на запрос без подписи. */
async function challengeOf(
  endpoint: IsapiEndpoint,
  timeoutMs: number,
  fail: (kind: IsapiErrorKind) => IsapiError,
): Promise<string | null> {
  const socket = await connectSocket(endpoint, timeoutMs, fail);
  return new Promise((resolve, reject) => {
    let head = '';
    const timer = setTimeout(() => done(() => reject(fail('timeout'))), timeoutMs);
    const done = (settle: () => void) => {
      clearTimeout(timer);
      socket.destroy();
      settle();
    };
    socket.on('data', (chunk: Buffer) => {
      head += chunk.toString('latin1');
      const end = head.indexOf('\r\n\r\n');
      if (end < 0 && head.length < MAX_ANSWER_BYTES) return;
      const headers = head.slice(0, end < 0 ? head.length : end);
      done(() => resolve(/\r\nwww-authenticate:\s*([^\r\n]+)/i.exec(headers)?.[1] ?? null));
    });
    socket.on('close', () => done(() => reject(fail('network'))));
    socket.on('error', () => done(() => reject(fail('network'))));
    socket.write(`GET ${CHALLENGE_PATH} HTTP/1.1\r\nHost: ${hostHeader(endpoint)}\r\nConnection: close\r\n\r\n`);
  });
}

/**
 * TCP или TLS к устройству. TLS — без проверки цепочки и имени, но с побайтовой
 * сверкой закреплённого сертификата до первого байта запроса; не закреплён —
 * отказ (`connectionGap` такое устройство и так не пускает).
 */
function connectSocket(endpoint: IsapiEndpoint, timeoutMs: number, fail: (kind: IsapiErrorKind) => IsapiError): Promise<Socket> {
  const port = endpoint.port ?? (endpoint.scheme === 'https' ? 443 : 80);
  return new Promise((resolve, reject) => {
    let socket: Socket;
    const timer = setTimeout(() => {
      socket.destroy();
      reject(fail('timeout'));
    }, timeoutMs);
    const settle = (error: IsapiError | null) => {
      clearTimeout(timer);
      socket.removeAllListeners('error');
      if (error === null) {
        resolve(socket);
        return;
      }
      socket.destroy();
      reject(error);
    };
    if (endpoint.scheme === 'http') {
      socket = connectTcp({ host: endpoint.host, port }, () => settle(null));
    } else {
      const pinned = endpoint.pinnedCertificatePem;
      // No SNI: the terminal is addressed by IP (peer-certificate.ts).
      const tls = connectTls({ host: endpoint.host, port, rejectUnauthorized: false, servername: '' }, () => {
        const raw = tls.getPeerCertificate(true)?.raw;
        const matches = pinned !== null && raw !== undefined && new X509Certificate(pinned).raw.equals(raw);
        settle(matches ? null : fail('tls'));
      });
      socket = tls;
    }
    socket.once('error', () => settle(fail('network')));
  });
}

function hostHeader(endpoint: IsapiEndpoint): string {
  const host = endpoint.host.includes(':') ? `[${endpoint.host}]` : endpoint.host;
  return endpoint.port === undefined ? host : `${host}:${endpoint.port}`;
}
