import { randomBytes } from 'node:crypto';
import { pcmuToPcma } from '../media/g711';
import { encodeRtp } from '../media/rtp';
import type { TalkChannel } from '../talk/intercom-talks';

/** 20 мс G.711 — 160 отсчётов. Тишина µ-law — `0xFF`. */
export const SIP_RTP_PACKET_BYTES = 160;
const PACKET_MS = 20;
const SILENCE = new Uint8Array(SIP_RTP_PACKET_BYTES).fill(0xff);

export interface SipRtpTalkSinkOptions {
  readonly payloadType: number;
  readonly codec: 'PCMU' | 'PCMA';
  /** Голос не уходит, пока не накопится столько байт (≈300 мс, шаг 176). До этого — тишина. */
  readonly prebufferBytes: number;
  /** Очередь не больше: сверх — выбрасывается старое. */
  readonly maxQueuedBytes: number;
}

/**
 * Голос оператора в RTP (шаг 216). Пакет каждые 20 мс, даже когда оператор
 * молчит: без RTP терминал рвёт вызов примерно за 7 с. Тишина автозавершения
 * разговора сюда не считается — её считает `IntercomTalks` по кускам `POST`.
 */
export class SipRtpTalkSink implements TalkChannel {
  private readonly queue: Uint8Array[] = [];
  private queued = 0;
  private flowing = false;
  private sequence = 0;
  private timestamp = 0;
  private readonly ssrc = randomBytes(4).readUInt32BE(0);
  private marker = true;
  private timer: ReturnType<typeof setInterval> | null = null;
  private closed = false;

  constructor(
    private readonly send: (packet: Uint8Array) => void,
    private readonly options: SipRtpTalkSinkOptions,
  ) {}

  /** Боевой ход: пакет каждые 20 мс. Тест зовёт `tick` сам. */
  start(): void {
    if (this.timer || this.closed) return;
    this.timer = setInterval(() => this.tick(), PACKET_MS);
    this.timer.unref?.();
  }

  write(chunk: Uint8Array): void {
    if (this.closed || chunk.length === 0) return;
    this.queue.push(chunk);
    this.queued += chunk.length;
    while (this.queued > this.options.maxQueuedBytes && this.queue.length > 1) {
      this.queued -= this.queue.shift()!.length;
    }
  }

  /** Один пакет. До запаса и в паузе — тишина, голос не тратится. */
  tick(): void {
    if (this.closed) return;
    const voice = this.flowing || this.queued >= this.options.prebufferBytes ? this.take(SIP_RTP_PACKET_BYTES) : null;
    if (voice) this.flowing = true;
    const pcm = voice ?? SILENCE;
    const payload = this.options.codec === 'PCMA' ? pcmuToPcma(pcm) : pcm;
    this.send(
      encodeRtp({
        marker: this.marker,
        payloadType: this.options.payloadType,
        sequence: this.sequence,
        timestamp: this.timestamp,
        ssrc: this.ssrc,
        payload,
      }),
    );
    this.marker = false;
    this.sequence = (this.sequence + 1) & 0xffff;
    this.timestamp = (this.timestamp + SIP_RTP_PACKET_BYTES) >>> 0;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.queue.length = 0;
    this.queued = 0;
  }

  /** Сколько голоса ещё лежит — для теста запаса. */
  get queuedBytes(): number {
    return this.queued;
  }

  private take(bytes: number): Uint8Array | null {
    if (this.queued < bytes) return null;
    const out = new Uint8Array(bytes);
    let filled = 0;
    while (filled < bytes) {
      const head = this.queue[0]!;
      const need = bytes - filled;
      if (head.length <= need) {
        out.set(head, filled);
        filled += head.length;
        this.queued -= head.length;
        this.queue.shift();
      } else {
        out.set(head.subarray(0, need), filled);
        this.queue[0] = head.subarray(need);
        this.queued -= need;
        filled = bytes;
      }
    }
    return out;
  }
}
