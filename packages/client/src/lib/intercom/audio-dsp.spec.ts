import { describe, expect, test } from 'bun:test';
import { MicEncoder, PlaybackBuffer, TALK_FRAME_SAMPLES } from './audio-dsp';
import { floatToMulaw, linearToMulaw, MULAW_TO_FLOAT, mulawToLinear } from './mulaw';

describe('µ-law', () => {
  test('0xFF — тишина, крайние байты — полная громкость обоих знаков', () => {
    expect(mulawToLinear(0xff)).toBe(0);
    expect(mulawToLinear(0x80)).toBe(32_124);
    expect(mulawToLinear(0x00)).toBe(-32_124);
    expect(MULAW_TO_FLOAT[0xff]).toBe(0);
  });

  test('кодирование и декодирование сходятся для всех 256 значений', () => {
    for (let byte = 0; byte < 256; byte++) {
      // 0x7F и 0xFF — оба ноль; кодер выбирает 0xFF.
      const expected = byte === 0x7f ? 0xff : byte;
      expect(linearToMulaw(mulawToLinear(byte))).toBe(expected);
    }
  });

  test('громкое за пределами −1…1 обрезается, а не переворачивается', () => {
    expect(floatToMulaw(5)).toBe(floatToMulaw(1));
    expect(floatToMulaw(-5)).toBe(floatToMulaw(-1));
    expect(mulawToLinear(floatToMulaw(1))).toBeGreaterThan(30_000);
  });
});

/** Кусок µ-law `ms` миллисекунд 8 кГц с постоянным значением. */
function mulawChunk(ms: number, byte = 0x80): Uint8Array {
  return new Uint8Array(ms * 8).fill(byte);
}

describe('PlaybackBuffer — звук терминала', () => {
  test('8 кГц → 48 кГц: на каждый входной отсчёт шесть выходных', () => {
    const buffer = new PlaybackBuffer(8_000, 48_000);
    buffer.push(mulawChunk(200));
    expect(buffer.bufferedMs).toBeCloseTo(200, 0);
  });

  test('пока не накоплено 120 мс — тишина; накопили — играет', () => {
    const buffer = new PlaybackBuffer(8_000, 48_000);
    const out = new Float32Array(128);
    buffer.push(mulawChunk(100));
    buffer.pull(out);
    expect(out.every((sample) => sample === 0)).toBe(true);
    buffer.push(mulawChunk(40));
    buffer.pull(out);
    expect(out[127]).toBeCloseTo(MULAW_TO_FLOAT[0x80]!, 5);
  });

  test('опустел — тишина вместо обрыва, и снова копит цель', () => {
    const buffer = new PlaybackBuffer(8_000, 8_000);
    buffer.push(mulawChunk(120));
    const out = new Float32Array(2_000);
    buffer.pull(out);
    expect(out[959]).not.toBe(0);
    expect(out[960]).toBe(0);
    buffer.push(mulawChunk(50));
    buffer.pull(out);
    expect(out[0]).toBe(0);
  });

  test('накопилось больше 400 мс — старое выброшено до 120 мс: задержка не растёт', () => {
    const buffer = new PlaybackBuffer(8_000, 48_000);
    buffer.push(mulawChunk(300, 0x00));
    buffer.push(mulawChunk(200, 0x80));
    expect(buffer.bufferedMs).toBeCloseTo(120, 0);
    const out = new Float32Array(128);
    buffer.pull(out);
    // Осталось новое (0x80 — положительное), а не старое (0x00 — отрицательное).
    expect(out[0]!).toBeGreaterThan(0);
  });

  test('44,1 кГц — дробный шаг передискретизации', () => {
    const buffer = new PlaybackBuffer(8_000, 44_100);
    buffer.push(mulawChunk(100));
    expect(buffer.bufferedMs).toBeCloseTo(100, 0);
  });
});

describe('MicEncoder — голос оператора', () => {
  test('48 кГц → кадры по 160 байт (20 мс при 8 кГц): секунда — 50 кадров', () => {
    const frames: Uint8Array[] = [];
    const encoder = new MicEncoder(48_000, (frame) => frames.push(frame));
    for (let i = 0; i < 375; i++) encoder.push(new Float32Array(128));
    expect(frames).toHaveLength(50);
    expect(frames.every((frame) => frame.length === TALK_FRAME_SAMPLES)).toBe(true);
    expect(frames[0]![0]).toBe(0xff);
  });

  test('44,1 кГц — тот же темп 50 кадров в секунду', () => {
    let count = 0;
    const encoder = new MicEncoder(44_100, () => count++);
    // Шаг 5,5125 дробный: последний отсчёт секунды — на границе, запас в полкадра.
    encoder.push(new Float32Array(44_100 + 441));
    expect(count).toBe(50);
  });

  test('уровень кадра — RMS: тишина 0, постоянный сигнал — его величина', () => {
    const levels: number[] = [];
    const encoder = new MicEncoder(8_000, (_frame, rms) => levels.push(rms));
    encoder.push(new Float32Array(TALK_FRAME_SAMPLES));
    encoder.push(new Float32Array(TALK_FRAME_SAMPLES).fill(0.5));
    expect(levels[0]).toBe(0);
    expect(levels[1]).toBeCloseTo(0.5, 5);
  });

  test('каждый кадр — свой буфер: отданный ворклетом без копии не перезаписывается', () => {
    const frames: Uint8Array[] = [];
    const encoder = new MicEncoder(8_000, (frame) => frames.push(frame));
    encoder.push(new Float32Array(TALK_FRAME_SAMPLES).fill(0.5));
    encoder.push(new Float32Array(TALK_FRAME_SAMPLES).fill(-0.5));
    expect(frames[0]!.buffer).not.toBe(frames[1]!.buffer);
    expect(frames[0]![0]).toBe(floatToMulaw(0.5));
  });
});
