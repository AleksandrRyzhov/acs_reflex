import type { RtpPacket } from './rtp';

/** Один кадр видео — то, что браузер отдаёт `VideoDecoder.decode` (ADR-0033, п. 2). */
export interface AccessUnit {
  /** Метка RTP кадра: такты 90 кГц, 32 бита без знака. */
  readonly timestamp90k: number;
  /** В кадре есть IDR — с него декодер начинает; SPS и PPS тогда стоят в начале `data`. */
  readonly keyframe: boolean;
  /** Annex B: каждый NAL — после стартового кода `00 00 00 01`. */
  readonly data: Uint8Array;
}

const NAL_IDR = 5;
const NAL_SPS = 7;
const NAL_PPS = 8;
const NAL_STAP_A = 24;
const NAL_FU_A = 28;
const START_CODE = new Uint8Array([0, 0, 0, 1]);

/**
 * Предел кадра. У терминала кадр ~5 КБ, до 7 КБ (разведка 173, Д6): мегабайт —
 * с запасом на IDR, а поток без конца кадра не съест память Pi.
 */
export const MAX_ACCESS_UNIT_BYTES = 1024 * 1024;

function nalType(nal: Uint8Array): number {
  return nal[0]! & 0x1f;
}

function concat(parts: readonly Uint8Array[], prefix: Uint8Array | null): Uint8Array {
  let size = 0;
  for (const part of parts) size += part.length + (prefix?.length ?? 0);
  const out = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    if (prefix) {
      out.set(prefix, offset);
      offset += prefix.length;
    }
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/**
 * RTP H.264 (RFC 6184) → кадры Annex B, без перекодирования: одиночный NAL
 * (1–23), STAP-A (24), FU-A (28). Остальные виды пакетизации терминал не шлёт
 * (разведка 173: только одиночные SPS/PPS и FU-A) — они пропускаются.
 *
 * - Граница кадра — бит `marker` или смена метки времени.
 * - Разрыв `seq` — брошены кадр, в котором он случился, и кадр, с которого поток
 *   продолжился (у первого мог пропасть хвост, у второго — голова); дальше —
 *   только со следующего IDR: P-кадр без опоры декодер браузера рисует мусором.
 *   С IDR и начинается выдача.
 * - SPS и PPS — последние увиденные (из SDP или потока); IDR без них в своём
 *   кадре получает их в начало. Пока SPS или PPS нет — кадры не отдаются.
 */
export class H264Depacketizer {
  private lastSps: Uint8Array | null = null;
  private lastPps: Uint8Array | null = null;
  private lastSequence: number | null = null;
  private waitingForIdr = true;
  /** Кадр, который собирается сейчас. */
  private timestamp: number | null = null;
  private nals: Uint8Array[] = [];
  private bytes = 0;
  private keyframe = false;
  private broken = false;
  /** FU-A в сборке: восстановленный заголовок NAL и куски. */
  private fragments: Uint8Array[] | null = null;

  constructor(
    private readonly emit: (unit: AccessUnit) => void,
    parameterSets: readonly Uint8Array[] = [],
  ) {
    for (const nal of parameterSets) this.rememberParameterSet(nal);
  }

  /** SPS, с которым выдаются кадры, — источник строки кодека (`avcCodecString`). */
  get sps(): Uint8Array | null {
    return this.lastSps;
  }

  push(packet: RtpPacket): void {
    // Терминал перед каждым IDR, кроме первого, шлёт два пустых пакета (marker, своя
    // нумерация seq — живой терминал, шаг 177): данных в них нет, в счёт разрывов не идут.
    // Пустой пакет следующим номером основной нумерации — просто сдвигает её.
    if (packet.payload.length === 0) {
      if (this.lastSequence !== null && packet.sequence === ((this.lastSequence + 1) & 0xffff)) this.lastSequence = packet.sequence;
      return;
    }
    const lost = this.lastSequence !== null && packet.sequence !== ((this.lastSequence + 1) & 0xffff);
    this.lastSequence = packet.sequence;
    if (lost) this.markBroken();
    if (this.timestamp !== null && packet.timestamp !== this.timestamp) this.flush();
    this.timestamp = packet.timestamp;
    if (lost) this.markBroken();
    this.take(packet.payload);
    if (packet.marker) this.flush();
  }

  private take(payload: Uint8Array): void {
    if (this.broken || payload.length === 0) return;
    this.bytes += payload.length;
    if (this.bytes > MAX_ACCESS_UNIT_BYTES) return this.markBroken();
    const type = nalType(payload);
    if (type >= 1 && type <= 23) return this.addNal(payload);
    if (type === NAL_STAP_A) return this.takeStapA(payload);
    if (type === NAL_FU_A) return this.takeFuA(payload);
  }

  /** STAP-A: после заголовка — NAL по очереди, перед каждым 2 байта длины. */
  private takeStapA(payload: Uint8Array): void {
    let offset = 1;
    while (offset < payload.length) {
      const size = offset + 2 <= payload.length ? (payload[offset]! << 8) | payload[offset + 1]! : 0;
      if (size === 0 || offset + 2 + size > payload.length) return this.markBroken();
      this.addNal(payload.subarray(offset + 2, offset + 2 + size));
      offset += 2 + size;
    }
  }

  /** FU-A: индикатор (F, NRI) + заголовок (S, E, тип NAL) + кусок NAL. */
  private takeFuA(payload: Uint8Array): void {
    if (payload.length < 3) return this.markBroken();
    const header = payload[1]!;
    if (header & 0x80) {
      // Новое начало при недособранном NAL — его конец потерян.
      if (this.fragments) return this.markBroken();
      this.fragments = [Uint8Array.of((payload[0]! & 0xe0) | (header & 0x1f))];
    } else if (!this.fragments) {
      return this.markBroken();
    }
    this.fragments.push(payload.subarray(2));
    if (header & 0x40) {
      const nal = concat(this.fragments, null);
      this.fragments = null;
      this.addNal(nal);
    }
  }

  private addNal(nal: Uint8Array): void {
    this.rememberParameterSet(nal);
    if (nalType(nal) === NAL_IDR) this.keyframe = true;
    this.nals.push(nal);
  }

  private rememberParameterSet(nal: Uint8Array): void {
    const type = nalType(nal);
    // SPS короче 4 байт не содержит профиля и уровня — строку кодека из него не собрать.
    if (type === NAL_SPS && nal.length >= 4) this.lastSps = nal;
    else if (type === NAL_PPS && nal.length >= 2) this.lastPps = nal;
  }

  private markBroken(): void {
    this.broken = true;
    this.nals = [];
    this.fragments = null;
    this.waitingForIdr = true;
  }

  private flush(): void {
    const { nals, keyframe, timestamp } = this;
    // Конец кадра посреди FU-A — NAL не собран целиком.
    const complete = !this.broken && this.fragments === null && nals.length > 0;
    this.nals = [];
    this.bytes = 0;
    this.keyframe = false;
    this.broken = false;
    this.fragments = null;
    if (!complete || (this.waitingForIdr && !keyframe)) return;
    const sps = this.lastSps;
    const pps = this.lastPps;
    if (!sps || !pps) return;
    this.waitingForIdr = false;
    let units = nals;
    if (keyframe) {
      const types = new Set(nals.map(nalType));
      if (!types.has(NAL_SPS) || !types.has(NAL_PPS)) {
        units = [sps, pps, ...nals.filter((nal) => nalType(nal) !== NAL_SPS && nalType(nal) !== NAL_PPS)];
      }
    }
    this.emit({ timestamp90k: timestamp!, keyframe, data: concat(units, START_CODE) });
  }
}
