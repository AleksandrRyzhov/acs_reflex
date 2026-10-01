import { Injectable } from '@nestjs/common';

/**
 * Captures in flight, one per device (step 124; stage2 plan, «Снятие фото и
 * карты терминалом»). In memory: one server drives the terminals, and a
 * restart ends every capture anyway.
 *
 * Two things hang on it:
 * - a second capture on the same terminal is refused — it would take whoever
 *   stands at the camera for the first one;
 * - the sync of the device holds: no round starts while the terminal waits
 *   for a face or a card (SyncTrigger). A round already running is not cut —
 *   its next requests wait in the lane behind the capture anyway (one request
 *   in flight); when the capture ends, what was asked meanwhile starts.
 */
@Injectable()
export class DeviceCaptures {
  private readonly capturing = new Set<string>();
  private readonly listeners = new Set<(deviceId: string) => void>();

  isCapturing(deviceId: string): boolean {
    return this.capturing.has(deviceId);
  }

  /**
   * Marks the device as capturing. `null` — it already is; otherwise the
   * function that ends it (idempotent, call it in `finally`).
   */
  begin(deviceId: string): (() => void) | null {
    if (this.capturing.has(deviceId)) return null;
    this.capturing.add(deviceId);
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      this.capturing.delete(deviceId);
      for (const listener of this.listeners) listener(deviceId);
    };
  }

  /** Called with the device id each time a capture ends. Returns the unsubscribe. */
  onEnded(listener: (deviceId: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
