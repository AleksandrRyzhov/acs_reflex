import encoderUrl from './worklets/pcmu-encoder.worklet.ts?worker&url';
import playerUrl from './worklets/pcmu-player.worklet.ts?worker&url';

/** Кадр ворклета `pcmu-encoder`. */
export interface MicFrame {
  readonly frame: Uint8Array;
  readonly rms: number;
}

/** Микрофон, подключённый к ворклету-кодеру; `close` отключает граф, но не трек. */
export interface MicCapture {
  close(): void;
}

/**
 * Звук окна разговора (шаг 177): один `AudioContext` на окно — и звук
 * терминала (`pcmu-player`), и микрофон (`pcmu-encoder`).
 *
 * Контекст создаётся сразу при открытии окна: окно открыли щелчком, и браузер
 * обычно даёт звук. Не дал (`suspended` — окно открылось само, шаг 179) —
 * кнопка «Включить звук» зовёт `resume()` по жесту пользователя.
 */
export class IntercomAudio {
  readonly context: AudioContext;
  private readonly ready: Promise<void>;
  private readonly gain: GainNode;
  private player: AudioWorkletNode | null = null;
  private closed = false;

  constructor(onStateChange: () => void) {
    this.context = new AudioContext({ latencyHint: 'interactive' });
    this.context.onstatechange = () => onStateChange();
    this.gain = this.context.createGain();
    this.gain.connect(this.context.destination);
    this.ready = Promise.all([
      this.context.audioWorklet.addModule(playerUrl),
      this.context.audioWorklet.addModule(encoderUrl),
    ]).then(() => undefined);
    // Ошибку загрузки ворклетов увидит тот, кто их ждёт (play, capture); здесь — не «unhandled».
    this.ready.catch(() => undefined);
  }

  get suspended(): boolean {
    return this.context.state === 'suspended';
  }

  resume(): Promise<void> {
    return this.context.resume();
  }

  setMuted(muted: boolean): void {
    this.gain.gain.value = muted ? 0 : 1;
  }

  /** Звук терминала с этой частотой (кадр `init`); прежний проигрыватель — сбрасывается. */
  async play(inputRate: number): Promise<void> {
    await this.ready;
    if (this.closed) return;
    this.player?.disconnect();
    this.player = new AudioWorkletNode(this.context, 'pcmu-player', {
      numberOfInputs: 0,
      outputChannelCount: [1],
      processorOptions: { inputRate },
    });
    this.player.connect(this.gain);
  }

  /** Кусок µ-law терминала; до `play` — выбрасывается. Буфер передаётся ворклету без копии. */
  push(mulaw: Uint8Array): void {
    this.player?.port.postMessage(mulaw, [mulaw.buffer]);
  }

  /** Микрофон → кадры µ-law 20 мс в `onFrame`. */
  async capture(stream: MediaStream, onFrame: (frame: MicFrame) => void): Promise<MicCapture> {
    await this.ready;
    const source = this.context.createMediaStreamSource(stream);
    const encoder = new AudioWorkletNode(this.context, 'pcmu-encoder', { numberOfOutputs: 1, outputChannelCount: [1] });
    encoder.port.onmessage = (event: MessageEvent<MicFrame>) => onFrame(event.data);
    source.connect(encoder);
    // Выход кодера — тишина; без подключения к выходу браузер узел не обрабатывает.
    encoder.connect(this.context.destination);
    return {
      close: () => {
        encoder.port.onmessage = null;
        source.disconnect();
        encoder.disconnect();
      },
    };
  }

  close(): void {
    this.closed = true;
    this.player?.disconnect();
    this.context.onstatechange = null;
    void this.context.close().catch(() => undefined);
  }
}
