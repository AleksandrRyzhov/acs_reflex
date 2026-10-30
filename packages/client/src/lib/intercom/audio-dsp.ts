import { floatToMulaw, MULAW_TO_FLOAT } from './mulaw';

/**
 * Обработка звука домофона (шаг 177) — чистая логика без Web Audio: её
 * используют ворклеты `worklets/*.worklet.ts`, а проверяют unit-тесты.
 */

/** Частота G.711 у терминала и у голоса оператора. */
export const TALK_SAMPLE_RATE = 8_000;

/** Кадр голоса оператора — 20 мс при 8 кГц. */
export const TALK_FRAME_SAMPLES = 160;

export interface PlaybackBufferOptions {
  /** Сколько накопить перед стартом и после опустошения. */
  readonly targetMs?: number;
  /** Больше — старое выбрасывается до `targetMs`: задержка не растёт. */
  readonly maxMs?: number;
}

/**
 * Звук терминала: µ-law 8 кГц → отсчёты частоты `AudioContext` (линейная
 * интерполяция) → кольцевой буфер. Цель — 120 мс: меньше — щелчки от
 * неровного прихода кадров по сети, больше — задержка разговора. Накопилось
 * больше 400 мс (вкладка подвисла, сеть отдала пачку) — старое выбрасывается
 * до цели; пусто — тишина, и снова копим цель.
 */
export class PlaybackBuffer {
  private readonly ring: Float32Array;
  private readonly step: number;
  private readonly targetSamples: number;
  private readonly maxSamples: number;
  private readIndex = 0;
  private size = 0;
  private primed = false;
  private phase = 0;
  private previous = 0;

  constructor(
    inputRate: number,
    private readonly outputRate: number,
    { targetMs = 120, maxMs = 400 }: PlaybackBufferOptions = {},
  ) {
    this.step = inputRate / outputRate;
    this.targetSamples = Math.round((outputRate * targetMs) / 1000);
    this.maxSamples = Math.round((outputRate * maxMs) / 1000);
    // Запас на один большой кусок сверх предела: обрезка — после записи.
    this.ring = new Float32Array(this.maxSamples * 2);
  }

  /** Сколько звука в буфере. */
  get bufferedMs(): number {
    return (this.size * 1000) / this.outputRate;
  }

  push(mulaw: Uint8Array): void {
    for (const byte of mulaw) {
      const sample = MULAW_TO_FLOAT[byte]!;
      while (this.phase < 1) {
        this.write(this.previous + (sample - this.previous) * this.phase);
        this.phase += this.step;
      }
      this.phase -= 1;
      this.previous = sample;
    }
    if (this.size > this.maxSamples) this.drop(this.size - this.targetSamples);
  }

  /** Заполняет `out` целиком: чего нет — тишина. */
  pull(out: Float32Array): void {
    if (!this.primed && this.size >= this.targetSamples) this.primed = true;
    const count = this.primed ? Math.min(this.size, out.length) : 0;
    for (let i = 0; i < count; i++) {
      out[i] = this.ring[this.readIndex]!;
      this.readIndex = (this.readIndex + 1) % this.ring.length;
    }
    this.size -= count;
    out.fill(0, count);
    if (this.size === 0) this.primed = false;
  }

  private write(sample: number): void {
    if (this.size === this.ring.length) this.drop(1);
    this.ring[(this.readIndex + this.size) % this.ring.length] = sample;
    this.size += 1;
  }

  private drop(count: number): void {
    this.readIndex = (this.readIndex + count) % this.ring.length;
    this.size -= count;
  }
}

/**
 * Голос оператора: отсчёты частоты `AudioContext` → 8 кГц усреднением (на
 * 48 кГц — по 6 отсчётов; усреднение заодно гасит частоты выше 4 кГц) →
 * µ-law кадрами по 20 мс. К каждому кадру — его уровень (RMS 0…1) для
 * полоски микрофона.
 */
export class MicEncoder {
  private readonly ratio: number;
  private frame = new Uint8Array(TALK_FRAME_SAMPLES);
  private filled = 0;
  private squares = 0;
  private position = 0;
  private sum = 0;
  private count = 0;

  constructor(
    inputRate: number,
    private readonly onFrame: (frame: Uint8Array, rms: number) => void,
  ) {
    this.ratio = inputRate / TALK_SAMPLE_RATE;
  }

  push(input: Float32Array): void {
    for (const sample of input) {
      this.sum += sample;
      this.count += 1;
      this.position += 1;
      if (this.position < this.ratio) continue;
      this.position -= this.ratio;
      this.emit(this.sum / this.count);
      this.sum = 0;
      this.count = 0;
    }
  }

  private emit(sample: number): void {
    this.frame[this.filled++] = floatToMulaw(sample);
    this.squares += sample * sample;
    if (this.filled < TALK_FRAME_SAMPLES) return;
    const frame = this.frame;
    const rms = Math.sqrt(this.squares / TALK_FRAME_SAMPLES);
    this.frame = new Uint8Array(TALK_FRAME_SAMPLES);
    this.filled = 0;
    this.squares = 0;
    this.onFrame(frame, rms);
  }
}
