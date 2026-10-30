/**
 * Ворклет `pcmu-player` (шаг 177): играет звук терминала. Основной поток
 * присылает куски µ-law (`port.postMessage(Uint8Array)`), буфер и
 * передискретизация — `PlaybackBuffer`. Подключается через `?worker&url`
 * Vite: отдельный файл со своим кодом (CSP `script-src 'self'` — не blob:).
 */
import { PlaybackBuffer } from '../audio-dsp';

// Глобальные имена AudioWorkletGlobalScope: в lib DOM их нет.
declare const sampleRate: number;
declare function registerProcessor(name: string, processor: unknown): void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

interface PlayerOptions {
  processorOptions: { inputRate: number };
}

class PcmuPlayer extends AudioWorkletProcessor {
  private readonly buffer: PlaybackBuffer;

  constructor(options: PlayerOptions) {
    super();
    this.buffer = new PlaybackBuffer(options.processorOptions.inputRate, sampleRate);
    this.port.onmessage = (event: MessageEvent<Uint8Array>) => this.buffer.push(event.data);
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const channels = outputs[0] ?? [];
    const first = channels[0];
    if (!first) return true;
    this.buffer.pull(first);
    for (let i = 1; i < channels.length; i++) channels[i]!.set(first);
    return true;
  }
}

registerProcessor('pcmu-player', PcmuPlayer);
