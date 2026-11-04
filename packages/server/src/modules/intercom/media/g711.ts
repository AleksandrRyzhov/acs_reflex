/**
 * G.711 µ-law и A-law (ITU-T). Браузер шага 177 играет только µ-law, поэтому
 * PCMA с терминала переводится таблицей, а не отдаётся отдельным кодеком.
 */

const BIAS = 0x84;
const CLIP = 32635;
const SEG_END = [0xff, 0x1ff, 0x3ff, 0x7ff, 0xfff, 0x1fff, 0x3fff, 0x7fff];

function segment(value: number): number {
  for (let index = 0; index < SEG_END.length; index++) if (value <= SEG_END[index]!) return index;
  return 8;
}

/** Линейный отсчёт → байт µ-law. Ноль — `0xFF` (тишина). */
export function linearToUlaw(sample: number): number {
  let pcm = sample;
  let mask: number;
  if (pcm < 0) {
    pcm = -pcm;
    mask = 0x7f;
  } else {
    mask = 0xff;
  }
  if (pcm > CLIP) pcm = CLIP;
  pcm += BIAS;
  const seg = segment(pcm);
  if (seg >= 8) return (0x7f ^ mask) & 0xff;
  return (((seg << 4) | ((pcm >> (seg + 3)) & 0x0f)) ^ mask) & 0xff;
}

function linearToAlaw(sample: number): number {
  let pcm = sample;
  let mask: number;
  if (pcm >= 0) {
    mask = 0xd5;
  } else {
    mask = 0x55;
    pcm = -pcm - 8;
  }
  if (pcm > CLIP) pcm = CLIP;
  const seg = segment(pcm);
  if (seg >= 8) return (0x7f ^ mask) & 0xff;
  const magnitude = seg < 2 ? (pcm >> 4) & 0x0f : (pcm >> (seg + 3)) & 0x0f;
  return (((seg << 4) | magnitude) ^ mask) & 0xff;
}

function ulawToLinear(ulaw: number): number {
  const value = (~ulaw) & 0xff;
  let magnitude = ((value & 0x0f) << 3) + BIAS;
  magnitude <<= (value & 0x70) >> 4;
  return value & 0x80 ? BIAS - magnitude : magnitude - BIAS;
}

function alawToLinear(alaw: number): number {
  const value = (alaw ^ 0x55) & 0xff;
  let magnitude = (value & 0x0f) << 4;
  const seg = (value & 0x70) >> 4;
  if (seg === 0) magnitude += 8;
  else if (seg === 1) magnitude += 0x108;
  else magnitude = (magnitude + 0x108) << (seg - 1);
  return value & 0x80 ? magnitude : -magnitude;
}

const PCMA_TO_PCMU = new Uint8Array(256);
const PCMU_TO_PCMA = new Uint8Array(256);
for (let index = 0; index < 256; index++) {
  PCMA_TO_PCMU[index] = linearToUlaw(alawToLinear(index));
  PCMU_TO_PCMA[index] = linearToAlaw(ulawToLinear(index));
}

/** A-law → µ-law, байт в байт. Новый буфер: исходный пакет RTP ещё нужен сокету. */
export function pcmaToPcmu(payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(payload.length);
  for (let index = 0; index < payload.length; index++) out[index] = PCMA_TO_PCMU[payload[index]!]!;
  return out;
}

/** µ-law → A-law. Голос оператора уже µ-law; на провод PCMA уходит эта таблица. */
export function pcmuToPcma(payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(payload.length);
  for (let index = 0; index < payload.length; index++) out[index] = PCMU_TO_PCMA[payload[index]!]!;
  return out;
}
