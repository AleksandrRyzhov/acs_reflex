import { createSocket, type Socket } from 'node:dgram';
import type { Env } from '../../../config/env.schema';

export type IntercomRtpPorts = Env['INTERCOM_RTP_PORTS'];

/**
 * Два UDP-порта на вызов (звук и видео). `0` в конфигурации — порт назначает
 * ОС. Порт считается занятым, пока сокет не закрылся: следующий bind не
 * должен попасть в `EADDRINUSE`.
 */
export class RtpPortPool {
  private live = 0;
  private readonly taken = new Set<number>();
  private readonly held = new Set<RtpReservation>();

  constructor(private readonly range: IntercomRtpPorts) {}

  get inUse(): number {
    return this.live;
  }

  reserve(): RtpReservation | null {
    if (this.range.ephemeral) {
      this.live += 2;
      const reservation = new RtpReservation(this, 0, 0);
      this.held.add(reservation);
      return reservation;
    }
    const ports: number[] = [];
    for (let port = this.range.first; port <= this.range.last && ports.length < 2; port++) {
      if (!this.taken.has(port)) ports.push(port);
    }
    if (ports.length < 2) return null;
    this.taken.add(ports[0]!);
    this.taken.add(ports[1]!);
    this.live += 2;
    const reservation = new RtpReservation(this, ports[0]!, ports[1]!);
    this.held.add(reservation);
    return reservation;
  }

  finish(reservation: RtpReservation, ports: readonly number[]): void {
    this.held.delete(reservation);
    for (const port of ports) if (port !== 0) this.taken.delete(port);
    this.live -= 2;
  }

  close(): void {
    for (const reservation of [...this.held]) reservation.release();
  }
}

/** Пара сокетов одного вызова. `release` идемпотентен и дожидается bind, если он ещё идёт. */
export class RtpReservation {
  readonly ready: Promise<unknown>;
  private resolveReady!: (value: unknown) => void;
  private rejectReady!: (error: unknown) => void;
  private settled = false;
  private gone = false;
  private finished = false;
  private binding: Promise<void> | null = null;
  private audio: Socket | null = null;
  private video: Socket | null = null;
  private owner: { close(): void } | null = null;

  constructor(
    private readonly pool: RtpPortPool,
    private readonly audioPort: number,
    private readonly videoPort: number,
  ) {
    this.ready = new Promise((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
    });
    // Вызов могут снять до `answer`: отказ промиса не должен ронять процесс.
    this.ready.catch(() => undefined);
  }

  get goneAlready(): boolean {
    return this.gone;
  }

  bind(host: string): Promise<void> {
    this.binding ??= this.bindNow(host);
    return this.binding;
  }

  get audioBound(): number {
    return this.audio?.address().port ?? this.audioPort;
  }

  get videoBound(): number {
    return this.video?.address().port ?? this.videoPort;
  }

  sockets(): { audio: Socket; video: Socket } | null {
    if (!this.audio || !this.video) return null;
    return { audio: this.audio, video: this.video };
  }

  attach(owner: { close(): void }): void {
    if (this.gone) {
      owner.close();
      return;
    }
    this.owner = owner;
    if (!this.settled) {
      this.settled = true;
      this.resolveReady(owner);
    }
  }

  release(): void {
    if (this.gone) return;
    this.gone = true;
    if (!this.settled) {
      this.settled = true;
      this.rejectReady(new Error('rtp released'));
    }
    const owner = this.owner;
    this.owner = null;
    owner?.close();
    void this.settle();
  }

  private async bindNow(host: string): Promise<void> {
    if (this.gone) return;
    this.audio = await bindUdp(this.audioPort, host);
    if (this.gone) return;
    this.video = await bindUdp(this.videoPort, host);
  }

  private async settle(): Promise<void> {
    try {
      await this.binding;
    } catch {
      // bind уже отказал — сокет, который успел открыться, закроет finish
    }
    this.finish();
  }

  private finish(): void {
    if (this.finished) return;
    this.finished = true;
    const sockets = [this.audio, this.video].filter((socket): socket is Socket => socket !== null);
    this.audio = null;
    this.video = null;
    const ports = [this.audioPort, this.videoPort];
    if (sockets.length === 0) {
      this.pool.finish(this, ports);
      return;
    }
    let left = sockets.length;
    for (const socket of sockets) {
      socket.close(() => {
        left -= 1;
        if (left === 0) this.pool.finish(this, ports);
      });
    }
  }
}

function bindUdp(port: number, host: string): Promise<Socket> {
  const socket = createSocket('udp4');
  socket.unref();
  return new Promise((resolve, reject) => {
    const fail = (error: Error): void => {
      socket.close();
      reject(error);
    };
    socket.once('error', fail);
    socket.bind(port, host, () => {
      socket.off('error', fail);
      socket.on('error', () => undefined);
      resolve(socket);
    });
  });
}
