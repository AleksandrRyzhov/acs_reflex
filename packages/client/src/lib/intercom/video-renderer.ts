/**
 * Видео терминала в `canvas` через WebCodecs (шаг 177, ADR-0033, п. 2): кадры
 * H.264 Annex B с сервера → `VideoDecoder` → рисуется только последний кадр.
 *
 * Задержка важнее плавности (Д1 ≤ 1 с): декодер настраивается на низкую
 * задержку, кадры не выстраиваются по меткам времени, а рисуются сразу, как
 * готовы; отстал декодер (`decodeQueueSize > 3`) — дельта-кадры до ключевого
 * пропускаются. Звук с картинкой не сводится по меткам (RTCP терминал не шлёт,
 * у видео и звука разные часы): оба идут с минимальной задержкой — у звука
 * буфер 120 мс.
 */

/** Отставание декодера, после которого дельта-кадры пропускаются до ключевого. */
const MAX_DECODE_QUEUE = 3;
/** Пока декодер настраивается, кадры копятся: первый ключевой кадр приходит сразу за `init`. */
const MAX_PENDING_FRAMES = 100;

export type VideoSupport = 'unknown' | 'supported' | 'unsupported';

interface PendingFrame {
  readonly keyframe: boolean;
  readonly timestamp: number;
  readonly data: Uint8Array;
}

export class VideoRenderer {
  private decoder: VideoDecoder | null = null;
  private config: VideoDecoderConfig | null = null;
  private configuring: Promise<void> | null = null;
  private pending: PendingFrame[] = [];
  private waitKeyframe = true;
  private latest: VideoFrame | null = null;
  private drawScheduled = 0;
  private codec: string | null = null;
  private closed = false;
  private lastTimestamp: number | null = null;
  private wraps = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly onSupport: (support: VideoSupport) => void,
  ) {}

  /** Кадр `init`: новый кодек — декодер перенастраивается (после переподключения — тот же кодек, ничего не нужно). */
  init(codec: string): void {
    if (codec === this.codec) return;
    this.codec = codec;
    this.dropDecoder();
    this.pending = [];
    this.configuring = this.configure(codec);
  }

  /** Метка — 90 кГц, 32 бита (переполняется раз в ~13 ч). */
  decode(keyframe: boolean, timestamp90k: number, data: Uint8Array): void {
    if (this.closed) return;
    const timestamp = this.toMicroseconds(timestamp90k);
    if (this.configuring) {
      if (keyframe) this.pending = [];
      if (this.pending.length < MAX_PENDING_FRAMES) this.pending.push({ keyframe, timestamp, data });
      return;
    }
    if (!this.config) return;
    this.decodeNow({ keyframe, timestamp, data });
  }

  close(): void {
    this.closed = true;
    this.dropDecoder();
    this.latest?.close();
    this.latest = null;
    if (this.drawScheduled) cancelAnimationFrame(this.drawScheduled);
  }

  private async configure(codec: string): Promise<void> {
    const config = await supportedConfig(codec);
    if (this.closed || codec !== this.codec) return;
    this.configuring = null;
    this.config = config;
    this.onSupport(config ? 'supported' : 'unsupported');
    if (!config) return;
    const pending = this.pending;
    this.pending = [];
    for (const frame of pending) this.decodeNow(frame);
  }

  private decodeNow(frame: PendingFrame): void {
    if (frame.keyframe) {
      this.waitKeyframe = false;
      // Ошибка декодера закрыла его — новый на ключевом кадре.
      this.decoder ??= this.createDecoder();
    }
    const decoder = this.decoder;
    if (this.waitKeyframe || !decoder) return;
    if (!frame.keyframe && decoder.decodeQueueSize > MAX_DECODE_QUEUE) {
      this.waitKeyframe = true;
      return;
    }
    try {
      decoder.decode(new EncodedVideoChunk({ type: frame.keyframe ? 'key' : 'delta', timestamp: frame.timestamp, data: frame.data }));
    } catch {
      this.dropDecoder();
    }
  }

  private createDecoder(): VideoDecoder | null {
    if (!this.config) return null;
    const decoder = new VideoDecoder({
      output: (videoFrame) => this.show(videoFrame),
      // Испорченный кадр закрывает декодер: ждём ключевой и начинаем заново.
      error: () => {
        if (this.decoder === decoder) this.dropDecoder();
      },
    });
    decoder.configure(this.config);
    return decoder;
  }

  private dropDecoder(): void {
    const decoder = this.decoder;
    this.decoder = null;
    this.waitKeyframe = true;
    if (decoder && decoder.state !== 'closed') decoder.close();
  }

  /** Только последний кадр: предыдущий, не успевший на экран, закрывается. */
  private show(frame: VideoFrame): void {
    if (this.closed) {
      frame.close();
      return;
    }
    this.latest?.close();
    this.latest = frame;
    this.drawScheduled ||= requestAnimationFrame(() => this.draw());
  }

  private draw(): void {
    this.drawScheduled = 0;
    const frame = this.latest;
    this.latest = null;
    if (!frame) return;
    try {
      if (this.canvas.width !== frame.displayWidth || this.canvas.height !== frame.displayHeight) {
        this.canvas.width = frame.displayWidth;
        this.canvas.height = frame.displayHeight;
      }
      this.canvas.getContext('2d')?.drawImage(frame, 0, 0);
    } finally {
      frame.close();
    }
  }

  /** 90 кГц → микросекунды, с учётом переполнения 32-битной метки. */
  private toMicroseconds(timestamp90k: number): number {
    if (this.lastTimestamp !== null && timestamp90k < this.lastTimestamp - 0x8000_0000) this.wraps += 1;
    this.lastTimestamp = timestamp90k;
    return Math.round(((this.wraps * 0x1_0000_0000 + timestamp90k) * 1_000_000) / 90_000);
  }
}

/**
 * Конфигурация, которую браузер декодирует: сначала с аппаратным декодером,
 * затем без предпочтения — `prefer-hardware` там, где его нет (виртуальная
 * машина, старая видеокарта), даёт «не поддерживается», а программный декодер
 * H.264 справится. Нет WebCodecs — `null`.
 */
async function supportedConfig(codec: string): Promise<VideoDecoderConfig | null> {
  if (typeof VideoDecoder === 'undefined') return null;
  for (const hardwareAcceleration of ['prefer-hardware', 'no-preference'] as const) {
    const config: VideoDecoderConfig = { codec, optimizeForLatency: true, hardwareAcceleration };
    try {
      const result = await VideoDecoder.isConfigSupported(config);
      if (result.supported) return config;
    } catch {
      // Кодек браузер не разобрал — как «не поддерживается».
    }
  }
  return null;
}
