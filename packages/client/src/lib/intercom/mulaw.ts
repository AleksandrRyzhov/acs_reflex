/**
 * G.711 µ-law (ITU-T G.711) — звук терминала и голос оператора (ADR-0033, п. 3).
 * Без библиотек: декодирование — таблица на 256 значений, кодирование — по
 * сегментам, как в эталонной реализации G.711.
 */

const BIAS = 0x84;
const CLIP = 32_635;

/** Байт µ-law → 16-битный отсчёт. */
export function mulawToLinear(byte: number): number {
  const u = ~byte & 0xff;
  const exponent = (u >> 4) & 0x07;
  const magnitude = ((((u & 0x0f) << 3) + BIAS) << exponent) - BIAS;
  return u & 0x80 ? -magnitude : magnitude;
}

/** Байт µ-law → отсчёт −1…1: таблица для ворклета, который играет звук терминала. */
export const MULAW_TO_FLOAT: Float32Array = (() => {
  const table = new Float32Array(256);
  for (let byte = 0; byte < 256; byte++) table[byte] = mulawToLinear(byte) / 32_768;
  return table;
})();

/** 16-битный отсчёт → байт µ-law. */
export function linearToMulaw(sample: number): number {
  let value = Math.round(sample);
  const sign = value < 0 ? 0x80 : 0;
  if (sign) value = -value;
  value = Math.min(value, CLIP) + BIAS;
  let exponent = 7;
  for (let mask = 0x4000; (value & mask) === 0 && exponent > 0; mask >>= 1) exponent--;
  const mantissa = (value >> (exponent + 3)) & 0x0f;
  return ~(sign | (exponent << 4) | mantissa) & 0xff;
}

/** Отсчёт −1…1 → байт µ-law (за пределами — обрезается). */
export function floatToMulaw(sample: number): number {
  return linearToMulaw(Math.max(-1, Math.min(1, sample)) * 32_767);
}
