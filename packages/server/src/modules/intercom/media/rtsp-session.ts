import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { DeviceConnectionFields } from '../../devices/connection/device-clients';
import type { DeviceSecretCipher } from '../../devices/credentials/device-secret-cipher';
import {
  buildDigestAuthorization,
  parseDigestChallenge,
  type DigestChallenge,
  type DigestCredentials,
} from '../../devices/isapi/digest';
import { avcCodecString } from './avc-codec-string';
import { H264Depacketizer, type AccessUnit } from './h264-depacketizer';
import { parseRtp } from './rtp';
import {
  RtspConnection,
  RtspError,
  rtspHeader,
  type RtspCloseReason,
  type RtspResponse,
} from './rtsp-connection';
import { parseSdp, resolveControlUrl, spropParameterSets } from './sdp';

/** Порт RTSP по умолчанию; свой порт терминала — из его возможностей (шаг 175). */
export const DEFAULT_RTSP_PORT = 554;
/**
 * Основной поток: H.264 1280×720 и звук G.711µ (разведка 173, Д6). Свой канал терминала —
 * `device_capabilities.video_channel` (шаг 217); этот — если терминал его не сообщил.
 */
export const MAIN_STREAM_CHANNEL = '101';

export interface RtspEndpoint {
  readonly deviceId: string;
  readonly host: string;
  readonly port: number;
  /** Канал `Streaming/Channels/<канал>`. */
  readonly channel: string;
  /** Те же, что у ISAPI. Не логируются и не попадают в ошибки. */
  readonly credentials: DigestCredentials;
}

/**
 * Адрес RTSP устройства: логин и пароль — те же, что у ISAPI, расшифровка — как
 * у `DeviceClients`. Звать для настроенного устройства (`connectionGap` — `null`).
 */
export function rtspEndpointOf(
  device: DeviceConnectionFields,
  cipher: DeviceSecretCipher,
  port = DEFAULT_RTSP_PORT,
  channel = MAIN_STREAM_CHANNEL,
): RtspEndpoint {
  const password = cipher.decrypt(device.id, {
    nonce: device.passwordNonce!,
    ciphertext: device.passwordCipher!,
    tag: device.passwordTag!,
    keyId: device.passwordKeyId!,
  });
  return { deviceId: device.id, host: device.host!, port, channel, credentials: { login: device.login!, password } };
}

/** Канал видео устройства: из возможностей (шаг 217), не сообщил — основной 101. */
export function videoChannelOf(device: { capabilities: { videoChannel: number | null } | null }): string {
  const channel = device.capabilities?.videoChannel;
  return channel === null || channel === undefined ? MAIN_STREAM_CHANNEL : String(channel);
}

export function rtspUrl(endpoint: Pick<RtspEndpoint, 'host' | 'port' | 'channel'>): string {
  const host = endpoint.host.includes(':') ? `[${endpoint.host}]` : endpoint.host;
  return `rtsp://${host}:${endpoint.port}/Streaming/Channels/${endpoint.channel}`;
}

/** Кусок звука G.711µ — полезная нагрузка RTP как есть; декодирует браузер (шаг 177). */
export interface AudioChunk {
  /** Метка RTP: отсчёты 8 кГц, 32 бита без знака. */
  readonly timestamp8k: number;
  readonly data: Uint8Array;
}

export interface RtspSessionHandlers {
  /**
   * Треки известны, `PLAY` ещё не отправлен (шаг 175): первый кадр приходит
   * раньше, чем `open` вернёт сессию. `audioClockRate` — частота PCMU из SDP,
   * `null` — сессия без звука.
   */
  described?(media: { readonly audioClockRate: number | null }): void;
  video(unit: AccessUnit): void;
  audio(chunk: AudioChunk): void;
  /** Ровно один раз после успешного `open`: обрыв, тишина или наш `close()` (`local`). */
  closed(reason: RtspCloseReason): void;
}

export interface RtspTimeouts {
  readonly connectMs: number;
  /** Ответ на любой запрос, кроме `TEARDOWN`. */
  readonly requestMs: number;
  /** Ни одного кадра `$` столько времени после `PLAY` — `closed('stalled')`. */
  readonly silenceMs: number;
  readonly teardownMs: number;
}

export const RTSP_TIMEOUTS: RtspTimeouts = { connectMs: 5_000, requestMs: 5_000, silenceMs: 5_000, teardownMs: 1_000 };

/** Срок сессии, когда терминал его не называет (RFC 2326, §12.37); терминал не называет (разведка 173, Д6). */
const DEFAULT_SESSION_TIMEOUT_S = 60;
const MAX_KEEP_ALIVE_S = 30;
/** Каналы `interleaved`: RTP видео — 0, звука — 2; RTCP (1, 3) терминал не шлёт. */
const VIDEO_CHANNEL = 0;
const AUDIO_CHANNEL = 2;

export class RtspAuthError extends RtspError {
  constructor(deviceId: string) {
    super('auth', `RTSP: credentials refused (device ${deviceId})`);
    this.name = 'RtspAuthError';
  }
}

/**
 * Сессия RTSP терминала (ADR-0033, п. 2, 3): `OPTIONS` → `DESCRIBE` (digest) →
 * `SETUP` видео и звука (TCP interleaved) → `PLAY` → `GET_PARAMETER` раз в
 * `min(timeout/2, 30)` с → `TEARDOWN`. Кадры H.264 — Annex B, звук — G.711µ как
 * есть: сервер байты только перекладывает.
 *
 * Второй 401 подряд — `RtspAuthError` без повторов: после 3–5 отказов терминал
 * блокирует IP (devices.md, «Ловушки терминала»). Медиа не пишется ни на диск,
 * ни в лог; в лог — метод, статус и id устройства.
 */
/** «Метод не поддерживается» на keep-alive — не отказ: терминал ответил, соединение живо. */
const KEEP_ALIVE_UNSUPPORTED = [405, 501];

export class RtspSession {
  private readonly logger = new Logger(RtspSession.name);
  private readonly url: string;
  private readonly tracks = new Map<number, 'video' | 'audio'>();
  private connection: RtspConnection | null = null;
  private depacketizer: H264Depacketizer | null = null;
  private challenge: DigestChallenge | null = null;
  private nc = 0;
  private sessionId: string | null = null;
  private sessionTimeoutS = DEFAULT_SESSION_TIMEOUT_S;
  /** URL совокупного управления (`PLAY`, keep-alive, `TEARDOWN`). */
  private controlUrl: string;
  private playing = false;
  private ended = false;
  private keepAliveTimer: ReturnType<typeof setInterval> | null = null;
  private silenceTimer: ReturnType<typeof setInterval> | null = null;
  private lastMediaAt = 0;
  private closing: Promise<void> | null = null;

  private constructor(
    private readonly endpoint: RtspEndpoint,
    private readonly handlers: RtspSessionHandlers,
    private readonly timeouts: RtspTimeouts,
  ) {
    this.url = rtspUrl(endpoint);
    this.controlUrl = this.url;
  }

  /**
   * Подключается и запускает поток. Кадры могут прийти раньше, чем вернётся
   * обещание. Неудача — `RtspAuthError` или `RtspError`, соединение уже закрыто
   * (с `TEARDOWN`, если `SETUP` успел), `closed` не вызывается.
   */
  static async open(
    endpoint: RtspEndpoint,
    handlers: RtspSessionHandlers,
    timeouts: RtspTimeouts = RTSP_TIMEOUTS,
  ): Promise<RtspSession> {
    const session = new RtspSession(endpoint, handlers, timeouts);
    try {
      await session.start();
    } catch (error) {
      await session.close();
      throw error;
    }
    return session;
  }

  /** `avc1.PPCCLL` из SPS потока; `null`, пока SPS не пришёл (до первого IDR). */
  get videoCodec(): string | null {
    const sps = this.depacketizer?.sps;
    return sps ? avcCodecString(sps) : null;
  }

  /** `TEARDOWN` (ждём не дольше `teardownMs`) и закрытие сокета. Повторный вызов ждёт первый. */
  close(): Promise<void> {
    this.closing ??= this.shutdown();
    return this.closing;
  }

  private async shutdown(): Promise<void> {
    const connection = this.connection;
    if (!connection || this.ended) return;
    this.stopTimers();
    if (this.sessionId !== null) {
      await connection
        .request('TEARDOWN', this.controlUrl, this.headers('TEARDOWN', this.controlUrl, {}), this.timeouts.teardownMs)
        .catch(() => undefined);
    }
    connection.close('local');
  }

  private async start(): Promise<void> {
    const { deviceId } = this.endpoint;
    this.connection = await RtspConnection.open({
      host: this.endpoint.host,
      port: this.endpoint.port,
      label: deviceId,
      connectTimeoutMs: this.timeouts.connectMs,
      onInterleaved: (channel, data) => this.onInterleaved(channel, data),
      onClose: (reason) => this.onClosed(reason),
    });
    await this.send('OPTIONS', this.url);
    const describe = await this.send('DESCRIBE', this.url, { Accept: 'application/sdp' });
    const sdp = parseSdp(describe.body);
    const base = rtspHeader(describe, 'content-base') ?? this.url;
    this.controlUrl = resolveControlUrl(base, sdp.control);
    const video = sdp.tracks.find((track) => track.media === 'video' && track.encoding === 'H264');
    if (!video) throw new RtspError('unsupported', `RTSP: no H.264 track in SDP (device ${deviceId})`);
    const audio = sdp.tracks.find((track) => track.media === 'audio' && track.encoding === 'PCMU');
    this.depacketizer = new H264Depacketizer((unit) => this.handlers.video(unit), spropParameterSets(video));
    await this.setup(resolveControlUrl(base, video.control), VIDEO_CHANNEL, 'video');
    if (audio) await this.setup(resolveControlUrl(base, audio.control), AUDIO_CHANNEL, 'audio');
    this.handlers.described?.({ audioClockRate: audio?.clockRate ?? null });
    await this.send('PLAY', this.controlUrl, { Range: 'npt=0.000-' });
    this.playing = true;
    this.lastMediaAt = performance.now();
    const keepAliveMs = Math.min(this.sessionTimeoutS / 2, MAX_KEEP_ALIVE_S) * 1000;
    this.keepAliveTimer = setInterval(() => void this.keepAlive(), keepAliveMs);
    this.silenceTimer = setInterval(() => this.checkSilence(), Math.min(this.timeouts.silenceMs / 2, 1000));
    this.logger.log(`RTSP device ${deviceId}: playing channel ${this.endpoint.channel}${audio ? ' with audio' : ''}`);
  }

  private async setup(url: string, channel: number, kind: 'video' | 'audio'): Promise<void> {
    const response = await this.send('SETUP', url, { Transport: `RTP/AVP/TCP;unicast;interleaved=${channel}-${channel + 1}` });
    if (this.sessionId === null) {
      // `Session: 1234ABCD;timeout=60` — id до `;`, срок в секундах необязателен.
      const [id = '', ...params] = (rtspHeader(response, 'session') ?? '').split(';');
      if (!id.trim()) throw new RtspError('protocol', `RTSP SETUP: no Session header (device ${this.endpoint.deviceId})`);
      this.sessionId = id.trim();
      const timeout = params.map((param) => /^\s*timeout=(\d+)\s*$/.exec(param)?.[1]).find(Boolean);
      if (timeout && Number(timeout) > 0) this.sessionTimeoutS = Number(timeout);
    }
    // Терминал повторяет каналы из запроса; если назначил свои — слушаем их.
    const assigned = /interleaved=(\d+)/.exec(rtspHeader(response, 'transport') ?? '')?.[1];
    this.tracks.set(assigned === undefined ? channel : Number(assigned), kind);
  }

  /**
   * Запрос с `Session` и digest; 401 — один повтор с новым вызовом, второй — `RtspAuthError`.
   * Не 2xx — `RtspError(status)`, кроме статусов из `tolerated`.
   */
  private async send(
    method: string,
    url: string,
    extra: Readonly<Record<string, string>> = {},
    tolerated: readonly number[] = [],
  ): Promise<RtspResponse> {
    const connection = this.connection!;
    const { deviceId } = this.endpoint;
    let response = await connection.request(method, url, this.headers(method, url, extra), this.timeouts.requestMs);
    if (response.status === 401) {
      this.logger.debug(`RTSP device ${deviceId}: ${method} 401`);
      const offers = response.headers.get('www-authenticate') ?? [];
      const challenge = offers.map(parseDigestChallenge).find((offer) => offer !== null) ?? null;
      // Без Digest (только Basic) пароль не отправляется вовсе.
      if (!challenge) throw new RtspAuthError(deviceId);
      this.challenge = challenge;
      this.nc = 0;
      response = await connection.request(method, url, this.headers(method, url, extra), this.timeouts.requestMs);
      if (response.status === 401) throw new RtspAuthError(deviceId);
    }
    this.logger.debug(`RTSP device ${deviceId}: ${method} ${response.status}`);
    if ((response.status < 200 || response.status >= 300) && !tolerated.includes(response.status)) {
      throw new RtspError('status', `RTSP ${method}: status ${response.status} (device ${deviceId})`);
    }
    return response;
  }

  private headers(method: string, url: string, extra: Readonly<Record<string, string>>): Record<string, string> {
    const headers: Record<string, string> = { ...extra };
    if (this.sessionId !== null) headers.Session = this.sessionId;
    if (this.challenge) {
      this.nc += 1;
      headers.Authorization = buildDigestAuthorization(this.challenge, this.endpoint.credentials, {
        method,
        uri: url,
        nc: this.nc,
        cnonce: randomBytes(8).toString('hex'),
      });
    }
    return headers;
  }

  private onInterleaved(channel: number, data: Uint8Array): void {
    this.lastMediaAt = performance.now();
    const kind = this.tracks.get(channel);
    const packet = kind ? parseRtp(data) : null;
    if (!packet) return;
    if (kind === 'video') this.depacketizer!.push(packet);
    else this.handlers.audio({ timestamp8k: packet.timestamp, data: packet.payload });
  }

  private async keepAlive(): Promise<void> {
    try {
      // F-KD-3323PMC отвечает на GET_PARAMETER 405 (его нет в `Public`), но сессию держит
      // (разведка 173 — 120 с; живой терминал, шаг 177): ответ — значит, соединение живо.
      await this.send('GET_PARAMETER', this.controlUrl, {}, KEEP_ALIVE_UNSUPPORTED);
    } catch (error) {
      this.connection!.close(error instanceof RtspError && error.kind === 'timeout' ? 'stalled' : 'protocol');
    }
  }

  private checkSilence(): void {
    if (performance.now() - this.lastMediaAt >= this.timeouts.silenceMs) this.connection!.close('stalled');
  }

  private stopTimers(): void {
    if (this.keepAliveTimer) clearInterval(this.keepAliveTimer);
    if (this.silenceTimer) clearInterval(this.silenceTimer);
    this.keepAliveTimer = null;
    this.silenceTimer = null;
  }

  private onClosed(reason: RtspCloseReason): void {
    this.stopTimers();
    this.ended = true;
    if (!this.playing) return;
    this.logger.log(`RTSP device ${this.endpoint.deviceId}: closed (${reason})`);
    this.handlers.closed(reason);
  }
}
