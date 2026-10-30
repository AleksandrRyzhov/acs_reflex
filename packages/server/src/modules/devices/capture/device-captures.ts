import { Injectable, type OnModuleDestroy } from '@nestjs/common';

export type CaptureKind = 'face' | 'card';

/** DI token of the capture timings (step 219; tests shorten them). */
export const DEVICE_CAPTURE_SETTINGS = Symbol('DEVICE_CAPTURE_SETTINGS');

/**
 * The capture as F-KD-3323PMC V4.48.40 does it (recon В22, ADR-0043) — another
 * firmware is recon, not a guess.
 */
export type DeviceCaptureSettings = {
  /** The terminal's own window, for the countdown in the browser: face 15–16.5 s, card ~16.8 s. */
  windowMs: Readonly<Record<CaptureKind, number>>;
  /**
   * Busy from the start of a capture we left without its answer (cancel, the
   * line, our timeout): the terminal cannot be told to stop and runs its
   * window out — face ~19.2 s, card ~17.1 s measured.
   */
  holdMs: Readonly<Record<CaptureKind, number>>;
  /** Busy after the terminal's own answer: ~3.5 s after a face `captureTimeout`; none after a card. */
  afterAnswerMs: Readonly<Record<CaptureKind, number>>;
  /** Busy for at most this long — the server waits and captures; longer — `device.captureBusy`. */
  waitBusyMs: number;
  /** The capture waits its turn in the device's lane at most this long, then `device.busy`. */
  queueWaitMs: number;
  /**
   * A card capture nobody answered ends in 404 `deviceError` (~16.8 s): not
   * sooner than this it is "no card", sooner — a real device error.
   */
  cardWindowEndMinMs: number;
};

export const DEFAULT_DEVICE_CAPTURE_SETTINGS: DeviceCaptureSettings = {
  windowMs: { face: 15_000, card: 16_000 },
  holdMs: { face: 20_000, card: 18_000 },
  afterAnswerMs: { face: 4_000, card: 0 },
  waitBusyMs: 5_000,
  queueWaitMs: 5_000,
  cardWindowEndMinMs: 10_000,
};

export type CaptureBegin =
  | { kind: 'started'; end: (terminalFreeAt: number) => void }
  | { kind: 'inProgress' }
  | { kind: 'terminalBusy'; remainingMs: number };

/**
 * Captures in flight, one per device (step 124; stage2 plan, «Снятие фото и
 * карты терминалом»), and how long the terminal stays busy after one
 * (step 219). In memory: one server drives the terminals, and a restart ends
 * every capture anyway.
 *
 * Two things hang on it:
 * - a second capture on the same terminal is refused — it would take whoever
 *   stands at the camera for the first one; after a capture we left (the
 *   terminal has no cancel, ADR-0043), until the terminal is free;
 * - the sync of the device holds: no round starts while the terminal waits
 *   for a face or a card, ours or one we left (SyncTrigger). A round already
 *   running is not cut — its next requests wait in the lane behind the
 *   capture anyway (one request in flight); when the terminal is free, what
 *   was asked meanwhile starts.
 */
@Injectable()
export class DeviceCaptures implements OnModuleDestroy {
  private readonly capturing = new Set<string>();
  /** The terminal is still in a capture we no longer wait for — until then. */
  private readonly busyUntil = new Map<string, { at: number; timer: ReturnType<typeof setTimeout> }>();
  private readonly listeners = new Set<(deviceId: string) => void>();

  /** A capture runs, or the terminal still runs one out: the sync holds. */
  isCapturing(deviceId: string, now: number = Date.now()): boolean {
    return this.capturing.has(deviceId) || (this.busyUntil.get(deviceId)?.at ?? 0) > now;
  }

  /**
   * Marks the device as capturing — or says why not: one is in flight, or
   * the terminal is busy for `remainingMs` more. `end(terminalFreeAt)` ends
   * it (idempotent, call it in `finally`): the terminal is free at that time,
   * and until then the device still counts as capturing.
   */
  begin(deviceId: string, now: number = Date.now()): CaptureBegin {
    if (this.capturing.has(deviceId)) return { kind: 'inProgress' };
    const busy = this.busyUntil.get(deviceId);
    if (busy && busy.at > now) return { kind: 'terminalBusy', remainingMs: busy.at - now };
    this.capturing.add(deviceId);
    let ended = false;
    return {
      kind: 'started',
      end: (terminalFreeAt) => {
        if (ended) return;
        ended = true;
        this.capturing.delete(deviceId);
        this.holdUntil(deviceId, terminalFreeAt);
      },
    };
  }

  /** Called with the device id each time the terminal is free again. Returns the unsubscribe. */
  onEnded(listener: (deviceId: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onModuleDestroy(): void {
    for (const busy of this.busyUntil.values()) clearTimeout(busy.timer);
    this.busyUntil.clear();
  }

  private holdUntil(deviceId: string, at: number): void {
    const previous = this.busyUntil.get(deviceId);
    if (previous) clearTimeout(previous.timer);
    this.busyUntil.delete(deviceId);
    const delay = at - Date.now();
    if (delay <= 0) {
      this.notify(deviceId);
      return;
    }
    const timer = setTimeout(() => {
      this.busyUntil.delete(deviceId);
      this.notify(deviceId);
    }, delay);
    // A terminal running out its window must not keep the process alive.
    timer.unref?.();
    this.busyUntil.set(deviceId, { at, timer });
  }

  private notify(deviceId: string): void {
    for (const listener of this.listeners) listener(deviceId);
  }
}
