import type { RemoteInfo } from 'node:dgram';
import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { AppConfigService } from '../../../config/app-config.service';
import { pcmaToPcmu } from '../media/g711';
import { H264Depacketizer } from '../media/h264-depacketizer';
import type { IntercomMediaSink, IntercomMediaSource } from '../media/intercom-media-source';
import { IntercomMediaHub } from '../media/intercom-media-hub';
import { parseRtp, type RtpPacket } from '../media/rtp';
import { TALK_BYTES_PER_SECOND, INTERCOM_TALK_SETTINGS, type IntercomTalkSettings } from '../talk/intercom-talk.settings';
import { RtpPortPool, RtpReservation } from './rtp-ports';
import { renderSdpAnswer, type SdpAnswerPlan } from './sdp-answer';
import { SipRtpTalkSink } from './sip-rtp-talk-sink';

/** Нет RTP от терминала дольше — вызов завершается. */
export const SIP_RTP_IDLE_MS = 10_000;

export interface SipCallMediaOpen {
  readonly deviceId: string;
  readonly offer: string;
  readonly remoteAddress: string;
  readonly ip: string;
  readonly bindHost: string;
  readonly onLost: () => void;
}

/**
 * RTP одного SIP-вызова: два сокета, звук в обе стороны, видео в хаб.
 * Сокеты и таймер закрываются при любом конце. Тела пакетов и SDP не логируются.
 */
export class SipCallMedia implements IntercomMediaSource {
  readonly kind = 'sip';
  readonly sdp: string;
  readonly sink: SipRtpTalkSink;
  private readonly plan: SdpAnswerPlan;
  private readonly video: H264Depacketizer;
  private out: IntercomMediaSink | null = null;
  private active = false;
  private closed = false;
  private audioLock: number | null = null;
  private videoLock: number | null = null;
  private idle: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly reservation: RtpReservation,
    private readonly hub: IntercomMediaHub,
    private readonly input: SipCallMediaOpen,
    rendered: { sdp: string; plan: SdpAnswerPlan },
    pacing: { prebufferBytes: number; maxQueuedBytes: number },
  ) {
    this.sdp = rendered.sdp;
    this.plan = rendered.plan;
    this.video = new H264Depacketizer((unit) => this.out?.video(unit));
    this.sink = new SipRtpTalkSink((packet) => this.sendAudio(packet), {
      payloadType: rendered.plan.audio.payloadType,
      codec: rendered.plan.audio.codec,
      prebufferBytes: pacing.prebufferBytes,
      maxQueuedBytes: pacing.maxQueuedBytes,
    });
  }

  get isClosed(): boolean {
    return this.closed;
  }

  listen(): void {
    const sockets = this.reservation.sockets();
    if (!sockets) return;
    sockets.audio.on('message', (msg, rinfo) => this.onPacket('audio', msg, rinfo));
    sockets.video.on('message', (msg, rinfo) => this.onPacket('video', msg, rinfo));
  }

  /** После `200 OK`: хаб берёт этот источник вместо RTSP, на терминал идёт тишина. */
  activate(): void {
    if (this.closed || this.active) return;
    this.active = true;
    this.hub.useSource(this.input.deviceId, this);
    this.sink.start();
    this.armIdle();
  }

  start(sink: IntercomMediaSink): void {
    this.out = sink;
  }

  stop(): void {
    this.out = null;
  }

  close(): void {
    if (this.closed) return;
    const activated = this.active;
    this.closed = true;
    this.active = false;
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
    this.out = null;
    this.sink.close();
    this.disarm();
    if (activated) this.hub.clearSource(this.input.deviceId, this);
    this.reservation.release();
  }

  private disarm(): void {
    const sockets = this.reservation.sockets();
    sockets?.audio.removeAllListeners('message');
    sockets?.video.removeAllListeners('message');
  }

  private sendAudio(packet: Uint8Array): void {
    const sockets = this.reservation.sockets();
    if (!sockets || this.closed) return;
    const port = this.audioLock ?? this.plan.audio.port;
    try {
      sockets.audio.send(packet, port, this.input.remoteAddress);
    } catch {
      // сокет уже закрыт
    }
  }

  private onPacket(kind: 'audio' | 'video', msg: Uint8Array, rinfo: RemoteInfo): void {
    if (this.closed || !sameHost(rinfo.address, this.input.remoteAddress)) return;
    const rtp = parseRtp(msg);
    if (!rtp) return;
    if (kind === 'audio') {
      if (this.audioLock === null) this.audioLock = rinfo.port;
      else if (rinfo.port !== this.audioLock) return;
    } else if (this.videoLock === null) this.videoLock = rinfo.port;
    else if (rinfo.port !== this.videoLock) return;
    this.saw();
    if (!this.active || !this.out) return;
    if (kind === 'audio') this.forwardAudio(rtp);
    else this.forwardVideo(rtp);
  }

  private forwardAudio(rtp: RtpPacket): void {
    if (rtp.payloadType !== this.plan.audio.payloadType || rtp.payload.length === 0) return;
    const data = this.plan.audio.codec === 'PCMA' ? pcmaToPcmu(rtp.payload) : rtp.payload;
    this.out?.audio({ timestamp8k: rtp.timestamp, data });
  }

  private forwardVideo(rtp: RtpPacket): void {
    if (this.plan.video === null || rtp.payloadType !== this.plan.video.payloadType) return;
    // Буфер датаграммы переиспользуется, а разборщик держит куски до конца кадра.
    const payload = new Uint8Array(rtp.payload);
    this.video.push({ ...rtp, payload });
  }

  private saw(): void {
    if (this.idle) this.armIdle();
  }

  private armIdle(): void {
    if (this.idle) clearTimeout(this.idle);
    const timer = setTimeout(() => {
      this.idle = null;
      if (!this.closed) this.input.onLost();
    }, SIP_RTP_IDLE_MS);
    timer.unref?.();
    this.idle = timer;
  }
}

function sameHost(left: string, right: string): boolean {
  return left.toLowerCase().replace(/^::ffff:/, '') === right.toLowerCase().replace(/^::ffff:/, '');
}

/** Порты RTP вызовов. Работа с сокетами — вне транзакции БД. */
@Injectable()
export class SipCallMediaService implements OnModuleDestroy {
  private readonly logger = new Logger(SipCallMediaService.name);
  private readonly pool: RtpPortPool;

  constructor(
    config: AppConfigService,
    private readonly hub: IntercomMediaHub,
    @Inject(INTERCOM_TALK_SETTINGS) private readonly talk: IntercomTalkSettings,
  ) {
    this.pool = new RtpPortPool(config.intercomRtpPorts);
  }

  get inUse(): number {
    return this.pool.inUse;
  }

  reserve(): RtpReservation | null {
    return this.pool.reserve();
  }

  /**
   * Bind и сборка ответа. `null` — вызов уже снят или в предложении нет звука
   * (движок тогда отвечает `488` сам, до резерва).
   */
  async open(reservation: RtpReservation, input: SipCallMediaOpen): Promise<SipCallMedia | null> {
    const bytes = (ms: number): number => Math.ceil((ms / 1000) * TALK_BYTES_PER_SECOND);
    try {
      await reservation.bind(input.bindHost);
      if (reservation.goneAlready) return null;
      const rendered = renderSdpAnswer(input.offer, {
        ip: input.ip,
        audioPort: reservation.audioBound,
        videoPort: reservation.videoBound,
      });
      if (!rendered) {
        reservation.release();
        return null;
      }
      const media = new SipCallMedia(reservation, this.hub, input, rendered, {
        prebufferBytes: bytes(this.talk.prebufferMs),
        maxQueuedBytes: Math.max(bytes(this.talk.maxQueuedMs), bytes(this.talk.prebufferMs)),
      });
      reservation.attach(media);
      if (reservation.goneAlready) return null;
      media.listen();
      this.logger.log(`Intercom RTP device ${input.deviceId}: up`);
      return media;
    } catch (error) {
      this.logger.error(
        `Intercom RTP device ${input.deviceId}: bind failed: ${error instanceof Error ? error.message : 'error'}`,
      );
      reservation.release();
      return null;
    }
  }

  onModuleDestroy(): void {
    this.pool.close();
  }
}
