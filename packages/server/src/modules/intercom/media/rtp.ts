/**
 * Заголовок RTP (RFC 3550, §5.1) — ровно то, что нужно разбору видео и звука
 * терминала (шаг 174). RTCP терминал не шлёт (разведка 173, Д6), его каналы
 * сессия не слушает.
 */
export interface RtpPacket {
  readonly marker: boolean;
  readonly payloadType: number;
  readonly sequence: number;
  /** Без знака, 32 бита: у видео — такты 90 кГц, у звука G.711 — отсчёты 8 кГц. */
  readonly timestamp: number;
  readonly ssrc: number;
  /** Полезная нагрузка без CSRC, расширения и заполнения — окно в исходный буфер, не копия. */
  readonly payload: Uint8Array;
}

const FIXED_HEADER_BYTES = 12;
const RTP_VERSION = 2;

/**
 * Разбирает пакет; `null` — не RTP версии 2 или длины в заголовке не сходятся
 * с размером пакета. Такой пакет сессия пропускает, а разрыв `seq` за ним
 * заметит разбор H.264.
 */
export function parseRtp(packet: Uint8Array): RtpPacket | null {
  if (packet.length < FIXED_HEADER_BYTES) return null;
  const first = packet[0]!;
  if (first >> 6 !== RTP_VERSION) return null;
  const csrcCount = first & 0x0f;
  let offset = FIXED_HEADER_BYTES + csrcCount * 4;
  if (first & 0x10) {
    // Расширение: 2 байта профиля, 2 байта длины в 32-битных словах, затем слова.
    if (packet.length < offset + 4) return null;
    offset += 4 + ((packet[offset + 2]! << 8) | packet[offset + 3]!) * 4;
  }
  let end = packet.length;
  if (first & 0x20) {
    // Заполнение: последний байт — его длина вместе с самим собой.
    const padding = packet[packet.length - 1]!;
    if (padding === 0) return null;
    end -= padding;
  }
  if (offset > end) return null;
  const second = packet[1]!;
  return {
    marker: (second & 0x80) !== 0,
    payloadType: second & 0x7f,
    sequence: (packet[2]! << 8) | packet[3]!,
    timestamp: ((packet[4]! << 24) | (packet[5]! << 16) | (packet[6]! << 8) | packet[7]!) >>> 0,
    ssrc: ((packet[8]! << 24) | (packet[9]! << 16) | (packet[10]! << 8) | packet[11]!) >>> 0,
    payload: packet.subarray(offset, end),
  };
}

/** Пакет RTP версии 2 без CSRC, расширения и заполнения. Нагрузка копируется. */
export function encodeRtp(packet: {
  marker: boolean;
  payloadType: number;
  sequence: number;
  timestamp: number;
  ssrc: number;
  payload: Uint8Array;
}): Uint8Array {
  const out = new Uint8Array(12 + packet.payload.length);
  const view = new DataView(out.buffer);
  out[0] = 0x80;
  out[1] = (packet.marker ? 0x80 : 0) | (packet.payloadType & 0x7f);
  view.setUint16(2, packet.sequence & 0xffff);
  view.setUint32(4, packet.timestamp >>> 0);
  view.setUint32(8, packet.ssrc >>> 0);
  out.set(packet.payload, 12);
  return out;
}
