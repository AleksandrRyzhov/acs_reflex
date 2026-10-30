/**
 * Кадрирование потока видео и звука терминала (шаг 175, ADR-0033, п. 2):
 * `GET /api/intercom/:deviceId/media` отдаёт подряд кадры
 *
 *   | тип, 1 байт | метка, 4 байта | длина, 4 байта | данные |
 *
 * Числа — big-endian, без знака. Сервер собирает кадры `encodeMediaFrame`,
 * клиент (шаг 177) разбирает `MediaFrameReader` — по кускам, как их отдаёт
 * `fetch`: граница куска с границей кадра не совпадает.
 *
 * Порядок у зрителя: `init`, затем ключевой кадр, затем видео и звук вперемешку.
 * `init` повторяется после переподключения к терминалу и при смене кодека —
 * декодер перенастраивается по нему. Видео без `init` и ключевого кадра не идёт.
 */

export const MEDIA_CONTENT_TYPE = 'application/vnd.reflex.media';

export const MEDIA_FRAME_TYPES = {
  /** JSON `MediaInit`; метка 0. */
  init: 1,
  /** H.264 Annex B, ключевой кадр (SPS и PPS — в нём же); метка — 90 кГц. */
  keyframe: 2,
  /** H.264 Annex B; метка — 90 кГц. */
  video: 3,
  /** G.711µ как есть; метка — отсчёты 8 кГц. */
  audio: 4,
  /** Пусто, раз в `MEDIA_HEARTBEAT_MS`: соединение живо, даже когда кадров нет. */
  heartbeat: 5,
  /** Пусто: связь с терминалом пропала, сервер переподключается. */
  reconnecting: 6,
  /** JSON `MediaEnd`; после него сервер закрывает поток. */
  end: 7,
} as const;

export type MediaFrameType = (typeof MEDIA_FRAME_TYPES)[keyof typeof MEDIA_FRAME_TYPES];

export const MEDIA_FRAME_HEADER_BYTES = 9;
/** Больше кадр не бывает: у сервера предел кадра H.264 — 1 МБ (шаг 174). Больше — поток испорчен. */
export const MEDIA_FRAME_MAX_BYTES = 2 * 1024 * 1024;
export const MEDIA_HEARTBEAT_MS = 5_000;

export interface MediaInit {
  /** `avc1.PPCCLL` из SPS потока — для `VideoDecoder.configure`. */
  readonly codec: string;
  /** `null` — у терминала нет звука в потоке. */
  readonly audio: 'pcmu' | null;
  readonly sampleRate: number;
}

/**
 * Почему сервер закрыл поток:
 * - `authFailed`    — терминал не принял пароль RTSP (повторов нет: после 3–5 отказов он блокирует адрес);
 * - `unavailable`   — терминал не отдал поток после переподключений;
 * - `slow`          — зритель не успевал принимать кадры;
 * - `deviceChanged` — устройство выключено, удалено, сменились адрес или пароль;
 * - `forbidden`     — права пользователя изменились или он отключён;
 * - `shutdown`      — сервер останавливается.
 */
export const MEDIA_END_REASONS = ['authFailed', 'unavailable', 'slow', 'deviceChanged', 'forbidden', 'shutdown'] as const;
export type MediaEndReason = (typeof MEDIA_END_REASONS)[number];

export interface MediaEnd {
  readonly reason: MediaEndReason;
}

export interface MediaFrame {
  readonly type: MediaFrameType;
  readonly timestamp: number;
  readonly data: Uint8Array;
}

const EMPTY = new Uint8Array(0);

export function encodeMediaFrame(type: MediaFrameType, timestamp: number, data: Uint8Array = EMPTY): Uint8Array {
  const frame = new Uint8Array(MEDIA_FRAME_HEADER_BYTES + data.length);
  const view = new DataView(frame.buffer);
  view.setUint8(0, type);
  view.setUint32(1, timestamp >>> 0);
  view.setUint32(5, data.length);
  frame.set(data, MEDIA_FRAME_HEADER_BYTES);
  return frame;
}

export function encodeMediaJsonFrame(type: typeof MEDIA_FRAME_TYPES.init, value: MediaInit): Uint8Array;
export function encodeMediaJsonFrame(type: typeof MEDIA_FRAME_TYPES.end, value: MediaEnd): Uint8Array;
export function encodeMediaJsonFrame(type: MediaFrameType, value: MediaInit | MediaEnd): Uint8Array {
  return encodeMediaFrame(type, 0, new TextEncoder().encode(JSON.stringify(value)));
}

/** Данные кадра `init` или `end`. */
export function decodeMediaJson<T extends MediaInit | MediaEnd>(frame: MediaFrame): T {
  return JSON.parse(new TextDecoder().decode(frame.data)) as T;
}

const KNOWN_TYPES = new Set<number>(Object.values(MEDIA_FRAME_TYPES));

/**
 * Разбор потока по кускам: `push` отдаёт кадры, собранные целиком, остаток
 * ждёт следующего куска. Неизвестный тип или длина больше
 * `MEDIA_FRAME_MAX_BYTES` — поток испорчен, исключение: дальше читать нечего.
 */
export class MediaFrameReader {
  private buffer: Uint8Array = EMPTY;

  push(chunk: Uint8Array): MediaFrame[] {
    this.buffer = this.buffer.length === 0 ? chunk : concat(this.buffer, chunk);
    const frames: MediaFrame[] = [];
    let offset = 0;
    while (this.buffer.length - offset >= MEDIA_FRAME_HEADER_BYTES) {
      const view = new DataView(this.buffer.buffer, this.buffer.byteOffset + offset, MEDIA_FRAME_HEADER_BYTES);
      const type = view.getUint8(0);
      const length = view.getUint32(5);
      if (!KNOWN_TYPES.has(type)) throw new Error(`Media stream: unknown frame type ${type}`);
      if (length > MEDIA_FRAME_MAX_BYTES) throw new Error(`Media stream: frame of ${length} bytes`);
      const end = offset + MEDIA_FRAME_HEADER_BYTES + length;
      if (end > this.buffer.length) break;
      // Копия: кусок `fetch` может переиспользоваться, а кадр живёт до декодера.
      frames.push({
        type: type as MediaFrameType,
        timestamp: view.getUint32(1),
        data: this.buffer.slice(offset + MEDIA_FRAME_HEADER_BYTES, end),
      });
      offset = end;
    }
    this.buffer = offset === 0 ? this.buffer : this.buffer.slice(offset);
    return frames;
  }

  /** Байт недособранного кадра — для проверки, что поток закончился на границе кадра. */
  get pending(): number {
    return this.buffer.length;
  }
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}
