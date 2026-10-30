/**
 * Ворклет `pcmu-encoder` (шаг 177): голос оператора с микрофона → µ-law
 * 8 кГц кадрами по 20 мс (`MicEncoder`). Кадр и его уровень уходят в
 * основной поток: `{ frame: Uint8Array, rms: number }`, буфер передаётся без
 * копии. Выход ворклета — тишина (подключён к `destination` только затем,
 * чтобы браузер его обрабатывал).
 */
import { MicEncoder } from '../audio-dsp';

declare const sampleRate: number;
declare function registerProcessor(name: string, processor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

class PcmuEncoder extends AudioWorkletProcessor {
  private readonly encoder = new MicEncoder(sampleRate, (frame, rms) =>
    this.port.postMessage({ frame, rms }, [frame.buffer]),
  );

  process(inputs: Float32Array[][]): boolean {
    const channel = inputs[0]?.[0];
    if (channel) this.encoder.push(channel);
    return true;
  }
}

registerProcessor('pcmu-encoder', PcmuEncoder);
