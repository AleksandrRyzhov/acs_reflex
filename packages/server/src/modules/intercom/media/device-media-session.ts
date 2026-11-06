import type { Logger } from '@nestjs/common';
import { encodeMediaFrame, encodeMediaJsonFrame, MEDIA_FRAME_TYPES, type MediaEndReason } from '@reflex/shared';
import { avcCodecStringOfFrame } from './avc-codec-string';
import type { AccessUnit } from './h264-depacketizer';
import type { IntercomMediaSettings } from './intercom-media.settings';
import type { MediaViewer } from './media-viewer';
import type { RtspCloseReason } from './rtsp-connection';
import { RtspAuthError, RtspSession, type AudioChunk, type RtspEndpoint } from './rtsp-session';

export interface DeviceMediaSessionHooks {
  /** Адрес RTSP по свежей строке устройства; `null` — устройства нет или оно не настроено. */
  endpoint(): Promise<RtspEndpoint | null>;
  /** Сессия закончилась — хаб убирает её из реестра. Зовётся ровно один раз. */
  ended(session: DeviceMediaSession): void;
}

interface GroupOfPictures {
  readonly frames: Uint8Array[];
  readonly start90k: number;
  bytes: number;
}

const RECONNECTING = encodeMediaFrame(MEDIA_FRAME_TYPES.reconnecting, 0);

/**
 * Видео одного терминала (ADR-0033, п. 6; шаг 175): одна сессия RTSP на всех
 * зрителей. Кадр собирается в буфер потока один раз и пишется каждому зрителю.
 *
 * - **Кэш группы кадров** — последний IDR и кадры после него (до `gopMaxMs` и
 *   `gopMaxBytes`): новый зритель видит картинку сразу, не ждёт следующего IDR
 *   (раз в 2 с). Вышли за предел — кэш выброшен до следующего IDR.
 * - **Обрыв** — `reconnecting` всем, попытки через `reconnectDelaysMs` (1, 2, 5 с);
 *   кончились — `end(unavailable)`. Счёт попыток сбрасывает только пришедший
 *   ключевой кадр: сессия, которая открывается и сразу рвётся, не крутится вечно.
 *   `RtspAuthError` — сразу `end(authFailed)`: после 3–5 отказов терминал
 *   блокирует адрес (devices.md, «Ловушки терминала»).
 * - Последний зритель ушёл — сессия живёт ещё `lingerMs` и закрывается с `TEARDOWN`.
 *   Пока кадры пишет SIP, таймер простоя не ставится и уже идущий снимается:
 *   сессию закроет конец вызова. Если после вызова зрители остались — снова RTSP.
 *
 * В памяти — только кэш (≤ 1 МБ) и звук заторов; на диск и в лог — ничего из медиа.
 */
export class DeviceMediaSession {
  private readonly viewers = new Map<string, MediaViewer>();
  private rtsp: RtspSession | null = null;
  private init: Uint8Array | null = null;
  private codec: string | null = null;
  private audioClockRate: number | null = null;
  private gop: GroupOfPictures | null = null;
  /** Неудачных попыток подряд. */
  private failures = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private lingerTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  /** RTP SIP-вызова вместо RTSP (шаг 216). Поколение отсекает опоздавший `connect`. */
  private external = false;
  private generation = 0;

  constructor(
    readonly deviceId: string,
    private readonly hooks: DeviceMediaSessionHooks,
    private readonly settings: IntercomMediaSettings,
    private readonly logger: Logger,
  ) {}

  get viewerCount(): number {
    return this.viewers.size;
  }

  /** Смотрит ли пользователь это устройство ещё в одном потоке. */
  hasViewerOf(userId: string): boolean {
    for (const viewer of this.viewers.values()) if (viewer.userId === userId) return true;
    return false;
  }

  /** Идёт ли сейчас сессия RTSP — для тестов. */
  get playing(): boolean {
    return this.rtsp !== null;
  }

  get isExternal(): boolean {
    return this.external;
  }

  /**
   * На время разговора RTSP закрывается, кадры пишет SIP. Зрители сбрасываются:
   * картинка и звук пойдут уже из RTP, со своим `init`.
   */
  adoptExternal(): void {
    if (this.stopped) return;
    this.external = true;
    this.generation += 1;
    this.audioClockRate = 8000;
    this.init = null;
    this.codec = null;
    this.gop = null;
    this.failures = 0;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    if (this.lingerTimer) clearTimeout(this.lingerTimer);
    this.lingerTimer = null;
    for (const viewer of this.viewers.values()) viewer.reset();
    const rtsp = this.rtsp;
    this.rtsp = null;
    void rtsp?.close();
  }

  /**
   * Конец SIP. Зрители остались — `reconnecting`, сброс и RTSP заново, как после
   * обрыва; счётчик попыток с нуля. Зрителей нет — сессию остановит хаб.
   */
  leaveExternal(): void {
    if (!this.external || this.stopped) return;
    this.external = false;
    this.generation += 1;
    this.init = null;
    this.codec = null;
    this.gop = null;
    this.audioClockRate = null;
    this.failures = 0;
    if (this.viewers.size === 0) return;
    for (const viewer of this.viewers.values()) {
      viewer.signal(RECONNECTING);
      viewer.reset();
    }
    this.retry();
  }

  ingestVideo(unit: AccessUnit): void {
    if (this.stopped || !this.external) return;
    this.deliverVideo(unit);
  }

  ingestAudio(chunk: AudioChunk): void {
    if (this.stopped || !this.external) return;
    this.deliverAudio(chunk);
  }

  start(): void {
    void this.connect();
  }

  add(viewer: MediaViewer): void {
    if (this.lingerTimer) clearTimeout(this.lingerTimer);
    this.lingerTimer = null;
    this.viewers.set(viewer.id, viewer);
    if (this.init && this.gop) viewer.replay(this.init, this.gop.frames);
  }

  /** Зритель ушёл сам (клиент закрыл соединение). Во время SIP сессию не гасим. */
  remove(viewerId: string): void {
    if (!this.viewers.delete(viewerId) || this.viewers.size > 0 || this.stopped) return;
    if (this.external) return;
    this.lingerTimer = setTimeout(() => void this.stop(null), this.settings.lingerMs);
  }

  /** Закрыть потоки этого пользователя (отзыв прав). */
  endUser(userId: string, reason: MediaEndReason): void {
    for (const viewer of this.viewers.values()) if (viewer.userId === userId) this.drop(viewer, reason);
  }

  /** Раз в `heartbeatMs`: heartbeat всем и закрытие тех, кто не читает дольше `slowViewerMs`. */
  heartbeat(frame: Uint8Array, now: number): void {
    for (const viewer of this.viewers.values()) {
      if (viewer.isSlow(now)) this.drop(viewer, 'slow');
      else viewer.signal(frame);
    }
  }

  /**
   * Конец сессии: зрителям — `end(reason)` (`null` — зрителей нет, закрытие по
   * простою), терминалу — `TEARDOWN`. Повторный вызов ничего не делает.
   */
  async stop(reason: MediaEndReason | null): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.lingerTimer) clearTimeout(this.lingerTimer);
    for (const viewer of this.viewers.values()) viewer.end(reason ?? 'shutdown');
    this.viewers.clear();
    this.gop = null;
    this.hooks.ended(this);
    this.logger.log(`Intercom media device ${this.deviceId}: stopped (${reason ?? 'idle'})`);
    const rtsp = this.rtsp;
    this.rtsp = null;
    await rtsp?.close();
  }

  private drop(viewer: MediaViewer, reason: MediaEndReason): void {
    viewer.end(reason);
    this.logger.log(`Intercom media device ${this.deviceId}: viewer closed (${reason})`);
    this.remove(viewer.id);
  }

  private async connect(): Promise<void> {
    this.retryTimer = null;
    const generation = this.generation;
    let endpoint: RtspEndpoint | null;
    try {
      endpoint = await this.hooks.endpoint();
    } catch (error) {
      this.logger.warn(`Intercom media device ${this.deviceId}: endpoint failed: ${error instanceof Error ? error.message : String(error)}`);
      if (!this.stopped && !this.external) this.retry();
      return;
    }
    if (this.stopped || this.external || generation !== this.generation) return;
    if (endpoint === null) {
      void this.stop('deviceChanged');
      return;
    }
    try {
      const session = await RtspSession.open(
        endpoint,
        {
          described: ({ audioClockRate }) => {
            if (!this.external) this.audioClockRate = audioClockRate;
          },
          video: (unit) => this.onVideo(unit),
          audio: (chunk) => this.onAudio(chunk),
          closed: (reason) => this.onClosed(session, reason),
        },
        this.settings.rtspTimeouts,
      );
      if (this.stopped || this.external || generation !== this.generation) {
        await session.close();
        return;
      }
      this.rtsp = session;
    } catch (error) {
      if (this.stopped || this.external) return;
      if (error instanceof RtspAuthError) {
        void this.stop('authFailed');
        return;
      }
      // Сообщения RtspError — метод, статус и id устройства, без адреса и пароля (шаг 174).
      this.logger.log(`Intercom media device ${this.deviceId}: open failed: ${error instanceof Error ? error.message : String(error)}`);
      this.retry();
    }
  }

  private retry(): void {
    const delay = this.settings.reconnectDelaysMs[this.failures];
    if (delay === undefined) {
      void this.stop('unavailable');
      return;
    }
    this.failures += 1;
    this.retryTimer = setTimeout(() => void this.connect(), delay);
  }

  private onClosed(session: RtspSession, reason: RtspCloseReason): void {
    if (this.stopped || this.external || reason === 'local' || this.rtsp !== session) return;
    this.rtsp = null;
    this.gop = null;
    for (const viewer of this.viewers.values()) {
      viewer.signal(RECONNECTING);
      viewer.reset();
    }
    this.retry();
  }

  private onVideo(unit: AccessUnit): void {
    if (this.stopped || this.external) return;
    this.deliverVideo(unit);
  }

  private deliverVideo(unit: AccessUnit): void {
    if (unit.keyframe) {
      this.failures = 0;
      const codec = avcCodecStringOfFrame(unit.data);
      if (codec !== null && (this.init === null || codec !== this.codec)) {
        this.codec = codec;
        this.init = encodeMediaJsonFrame(MEDIA_FRAME_TYPES.init, {
          codec,
          audio: this.audioClockRate === null ? null : 'pcmu',
          sampleRate: this.audioClockRate ?? 8000,
        });
      }
    }
    const init = this.init;
    if (init === null) return;
    const frame = encodeMediaFrame(unit.keyframe ? MEDIA_FRAME_TYPES.keyframe : MEDIA_FRAME_TYPES.video, unit.timestamp90k, unit.data);
    this.remember(unit, frame);
    for (const viewer of this.viewers.values()) {
      viewer.video(frame, unit.keyframe, init);
      if (viewer.isSlow(performance.now())) this.drop(viewer, 'slow');
    }
  }

  private remember(unit: AccessUnit, frame: Uint8Array): void {
    if (unit.keyframe) {
      this.gop = { frames: [frame], start90k: unit.timestamp90k, bytes: frame.length };
      return;
    }
    const gop = this.gop;
    if (!gop) return;
    const elapsedMs = ((unit.timestamp90k - gop.start90k) >>> 0) / 90;
    if (elapsedMs > this.settings.gopMaxMs || gop.bytes + frame.length > this.settings.gopMaxBytes) {
      this.gop = null;
      return;
    }
    gop.frames.push(frame);
    gop.bytes += frame.length;
  }

  private onAudio(chunk: AudioChunk): void {
    if (this.stopped || this.external) return;
    this.deliverAudio(chunk);
  }

  private deliverAudio(chunk: AudioChunk): void {
    const frame = encodeMediaFrame(MEDIA_FRAME_TYPES.audio, chunk.timestamp8k, chunk.data);
    const rate = this.audioClockRate ?? 8000;
    for (const viewer of this.viewers.values()) viewer.audio(frame, chunk.timestamp8k, rate);
  }
}
