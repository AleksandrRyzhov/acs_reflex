import { TALK_SAMPLE_RATE } from './audio-dsp';

/** Пачка голоса — 100 мс (ADR-0033, п. 3): +100 мс задержки за отсутствие WebSocket. */
export const TALK_CHUNK_BYTES = TALK_SAMPLE_RATE / 10;
/** Запросов в полёте не больше — иначе на медленной сети они обгоняли бы друг друга. */
export const TALK_MAX_IN_FLIGHT = 2;
/** Отстали больше чем на 500 мс — старое выбрасывается: собеседнику нужен голос сейчас, а не полсекунды назад. */
export const TALK_MAX_LAG_BYTES = TALK_SAMPLE_RATE / 2;
/** Столько неудач подряд (не «разговор завершён») — сеть пропала, разговор заканчивается. */
export const TALK_MAX_FAILURES = 20;

export type TalkSend = (seq: number, chunk: Uint8Array<ArrayBuffer>) => Promise<void>;

/**
 * Голос оператора на сервер (шаг 177): кадры ворклета по 20 мс → пачки по
 * 100 мс → `POST …/audio` с `X-Seq`. Темп задаёт ворклет (кадры приходят в
 * реальном времени), поэтому сервер не получает звук быстрее, чем он звучит.
 *
 * Номер — при постановке в очередь: выброшенная пачка оставляет пропуск,
 * сервер его не заполняет. `onFailed` — разговор закончился на сервере
 * (`isEnded(error)`) или сеть не отвечает `TALK_MAX_FAILURES` раз подряд;
 * после него ничего не отправляется.
 */
export class TalkUploader {
  private seq = 0;
  private partial: Uint8Array[] = [];
  private partialBytes = 0;
  private readonly queue: Array<{ seq: number; chunk: Uint8Array<ArrayBuffer> }> = [];
  private queuedBytes = 0;
  private inFlight = 0;
  private failures = 0;
  private stopped = false;

  constructor(
    private readonly send: TalkSend,
    private readonly isEnded: (error: unknown) => boolean,
    private readonly onFailed: (error: unknown) => void,
  ) {}

  push(frame: Uint8Array): void {
    if (this.stopped) return;
    this.partial.push(frame);
    this.partialBytes += frame.length;
    if (this.partialBytes < TALK_CHUNK_BYTES) return;
    this.enqueue(concat(this.partial, this.partialBytes));
    this.partial = [];
    this.partialBytes = 0;
  }

  stop(): void {
    this.stopped = true;
    this.queue.length = 0;
    this.queuedBytes = 0;
  }

  private enqueue(chunk: Uint8Array<ArrayBuffer>): void {
    this.queue.push({ seq: this.seq++, chunk });
    this.queuedBytes += chunk.length;
    while (this.queuedBytes > TALK_MAX_LAG_BYTES) {
      const dropped = this.queue.shift()!;
      this.queuedBytes -= dropped.chunk.length;
    }
    this.pump();
  }

  private pump(): void {
    while (!this.stopped && this.inFlight < TALK_MAX_IN_FLIGHT && this.queue.length > 0) {
      const next = this.queue.shift()!;
      this.queuedBytes -= next.chunk.length;
      this.inFlight += 1;
      this.send(next.seq, next.chunk).then(
        () => this.settle(null),
        (error: unknown) => this.settle(error),
      );
    }
  }

  private settle(error: unknown): void {
    this.inFlight -= 1;
    if (this.stopped) return;
    if (error === null) {
      this.failures = 0;
    } else if (this.isEnded(error) || ++this.failures >= TALK_MAX_FAILURES) {
      this.stop();
      this.onFailed(error);
      return;
    }
    this.pump();
  }
}

function concat(parts: readonly Uint8Array[], total: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
