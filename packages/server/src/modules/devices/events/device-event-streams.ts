import { Inject, Injectable, Logger } from '@nestjs/common';
import { ThrottledLog } from '../../../common/logging/throttled-log';
import { formatErrorMessage, type DeviceEventStreamState, type ErrorCode } from '@reflex/shared';
import { BackgroundWork } from '../../../common/lifecycle/background-work';
import { driverOf } from '../catalog/device-driver';
import { addressOf, connectionKey, DeviceClients } from '../connection/device-clients';
import { backoffDelayMs } from '../connection/device-connection.constants';
import { DeviceConnections } from '../connection/device-connections';
import { toDeviceException } from '../connection/device-errors';
import type { RuntimeDevice } from '../devices.repository';
import type { IsapiClient, IsapiStream } from '../isapi/isapi-client';
import { IsapiError } from '../isapi/isapi-errors';
import { DEFAULT_MULTIPART_LIMITS, isTextualPart, readMultipart, type MultipartPartHead } from '../isapi/multipart';
import { DeviceClocks } from '../runtime/device-clocks';
import { DeviceEvents, fetchable } from './device-events';
import { DevicePassagePhotos, type StreamEvent } from './device-passage-photos';
import { isPicturePart, parseStreamPart, subscribeEventBody, SUBSCRIBE_EVENT_PATH, type CenterCallCommand } from './event-stream';

/**
 * Кнопка «Центр» на терминале (шаг 178): `current` — `currentEvent` части,
 * `false` — досланная при переподключении, `null` — поля нет.
 */
export type CenterCallListener = (deviceId: string, cmdType: CenterCallCommand, current: boolean | null) => void;

/** DI token of the stream's intervals (plan, «Эксплуатация»: constants with DI tokens). */
export const DEVICE_EVENT_STREAM_SETTINGS = Symbol('DEVICE_EVENT_STREAM_SETTINGS');

export type DeviceEventStreamSettings = {
  /** Asked of the terminal; it sends one every 10–18 s for 10 (recon В5). Range 1–30 (subscribeEventCap). */
  heartbeatSeconds: number;
  /**
   * How late a heartbeat may arrive past `heartbeatSeconds` (recon В5: asked
   * 10 → observed up to 18). The silence budget uses asked + this, so a late
   * but live stream is not cut as dead.
   */
  heartbeatLateSeconds: number;
  /** No data for this many (asked + late) heartbeat intervals — the stream is dead: cut and opened again. */
  silentHeartbeats: number;
  /**
   * Pauses between reopenings, doubling with each failure. Every opening and
   * closing is an event in the terminal's own log (0x3/0x79, 0x3/0x7a —
   * ADR-0011, п. 10): a stream that keeps breaking must not flood it.
   */
  backoffInitialMs: number;
  backoffMaxMs: number;
  /** A stream that lived this long before it broke was fine: the pauses start over. */
  stableAfterMs: number;
  /**
   * The terminal refused the subscription — not supported, anything that is
   * not a busy, a network failure or no free slot (`deployExceedMax` is
   * reopened on the backoff). The device stays on "poll only" and the
   * subscription is asked again this much later.
   */
  unavailableRetryMs: number;
};

export const DEFAULT_DEVICE_EVENT_STREAM_SETTINGS: DeviceEventStreamSettings = {
  heartbeatSeconds: 10,
  // 10 + 8 = 18 с — верх разведки В5; ×3 интервала ≈ 54 с тишины до cut.
  heartbeatLateSeconds: 8,
  silentHeartbeats: 3,
  backoffInitialMs: 1_000,
  backoffMaxMs: 60_000,
  stableAfterMs: 60_000,
  unavailableRetryMs: 5 * 60_000,
};

/** How long without bytes before the watchdog cuts the stream. */
export function streamSilenceMs(
  settings: Pick<DeviceEventStreamSettings, 'heartbeatSeconds' | 'heartbeatLateSeconds' | 'silentHeartbeats'>,
): number {
  return (settings.heartbeatSeconds + settings.heartbeatLateSeconds) * settings.silentHeartbeats * 1000;
}

/**
 * Бюджет тишины при дефолтных настройках. Тесты и документация берут его
 * отсюда (или через `streamSilenceMs(settings)` при оверрайде) — не
 * дублируют 30_000 / 54_000. Меняешь поля выше — меняется и это.
 */
export const DEFAULT_STREAM_SILENCE_MS = streamSilenceMs(DEFAULT_DEVICE_EVENT_STREAM_SETTINGS);

/**
 * - `off`        — no stream wanted: the device is not adopted, not online, disabled;
 * - `connecting` — opening, or waiting to reopen after a break;
 * - `live`       — open; searches follow its signals, the poll is the safety poll;
 * - `pollOnly`   — the terminal refused the subscription: the poll every 10 s is all there is.
 *
 * In shared since step 125: the diagnostics show it.
 */
export type { DeviceEventStreamState };

/** In memory, for the diagnostics of step 125. */
export type DeviceEventStreamStatus = {
  state: DeviceEventStreamState;
  since: string | null;
  lastDataAt: string | null;
  error: { code: ErrorCode; message: string } | null;
};

type StatusError = { code: ErrorCode; params: Record<string, string> };

/** Why we cut a stream ourselves: `stopped` — not wanted any more (or shutdown), `silent` — the watchdog. */
type Cut = 'stopped' | 'silent';

type Stream = {
  /** connectionKey the stream was opened with: new parameters — a new stream. */
  key: string;
  abort: AbortController;
  openedAt: number | null;
  lastDataAt: number;
  cut: Cut | null;
};

type Entry = {
  deviceId: string;
  stream: Stream | null;
  /** The stream's task, until it has fully ended (a cut stream is still closing). */
  running: Promise<void> | null;
  failures: number;
  nextAt: number;
  state: DeviceEventStreamState;
  since: number | null;
  error: StatusError | null;
};

/**
 * The event stream of each adopted online device, as a SIGNAL (step 101;
 * stage2 plan, «События устройств»; ADR-0011, п. 8; ADR-0016): `subscribeEvent`
 * with a 10 s heartbeat. No event row comes from it — an event in it makes
 * DeviceEvents search the log by cursor, the one writer of terminal events into `events`;
 * its heartbeats tell DeviceConnections that the terminal is on the line, and
 * DeviceClocks what its clock shows (a drift is set at once, not in an hour). The
 * pictures after the events go to DevicePassagePhotos (step 102): the
 * terminal gives them out nowhere else.
 *
 * - One stream per device, past the device's lane (plan, DeviceLane: "поток
 *   тревог идёт мимо очереди"): it would hold the lane's one slot forever.
 *   Its own client, so its own nonce context (ADR-0012, п. 3), and the
 *   device's auth guard: a refusal of the password stops both channels.
 * - Read only where events are read: adopted, online (DeviceEvents' rule).
 * - Watchdog: no data for 3×(asked heartbeat + late skew) — cut and reopened
 *   (≈54 s at defaults; recon В5 heartbeats arrive in 10–18 s).
 * - Stream end pokes the connection check only on network/timeout/TLS. Silent
 *   cut and a clean close by the terminal (common after a face pass on F-KD)
 *   just reopen — like iVMS — so the status does not flicker «связь потеряна».
 * - Reopened with backoff; a refusal of the subscription puts the device on
 *   "poll only" and asks again in 5 min — except "no free slot"
 *   (`deployExceedMax`, one subscription per IP address): that is usually our
 *   own previous one not yet let go of, reopened on the backoff.
 */
@Injectable()
export class DeviceEventStreams {
  private readonly logger = new Logger(DeviceEventStreams.name);
  /** Lines that repeat per round or tick (step 125). */
  private readonly throttled = new ThrottledLog(this.logger);
  private readonly entries = new Map<string, Entry>();
  private readonly work = new BackgroundWork();
  private readonly callListeners = new Set<CenterCallListener>();

  constructor(
    private readonly clients: DeviceClients,
    private readonly connections: DeviceConnections,
    private readonly events: DeviceEvents,
    private readonly photos: DevicePassagePhotos,
    private readonly clocks: DeviceClocks,
    @Inject(DEVICE_EVENT_STREAM_SETTINGS) private readonly settings: DeviceEventStreamSettings,
  ) {}

  /**
   * One supervisor tick: opens the streams that are due, cuts the ones no
   * longer wanted or gone silent. Returns at once; a stream lives in the
   * background until cut.
   */
  maintain(devices: readonly RuntimeDevice[], now: number = Date.now()): void {
    const ids = new Set(devices.map((device) => device.id));
    for (const [id, entry] of this.entries) {
      if (ids.has(id)) continue;
      if (entry.stream) this.cut(entry.stream, 'stopped');
      this.entries.delete(id);
    }

    const silence = streamSilenceMs(this.settings);
    for (const device of devices) {
      const entry = this.entryOf(device.id);
      // ZKTeco Push шлёт rtlog сам — ISAPI subscribeEvent не открываем (ADR-0053).
      const wanted =
        fetchable(device) &&
        this.connections.onlineSince(device.id) !== null &&
        driverOf(device) === 'isapi';

      if (entry.stream) {
        if (!wanted || entry.stream.key !== connectionKey(device)) this.cut(entry.stream, 'stopped');
        else if (now - entry.stream.lastDataAt > silence) this.cut(entry.stream, 'silent');
        continue;
      }
      // A cut stream still closing: its end decides what comes next.
      if (entry.running) continue;

      if (!wanted) {
        // Back online later — the subscription is tried at once, refused or not before.
        entry.failures = 0;
        entry.nextAt = 0;
        this.setState(entry, 'off', null);
        continue;
      }
      if (device.capabilities?.supportsSubscribeEvent === false) {
        this.setState(entry, 'pollOnly', { code: 'device.notSupported', params: paramsOf(device) });
        continue;
      }
      if (now < entry.nextAt) continue;
      this.open(device, entry);
    }
  }

  /** Подписка на «Центр» (домофония). Поток — только сигнал: ни журнала, ни курсора. */
  onCenterCall(listener: CenterCallListener): () => void {
    this.callListeners.add(listener);
    return () => this.callListeners.delete(listener);
  }

  statusOf(deviceId: string): DeviceEventStreamStatus {
    const entry = this.entries.get(deviceId);
    if (!entry) return { state: 'off', since: null, lastDataAt: null, error: null };
    const lastDataAt = entry.stream?.openedAt ? entry.stream.lastDataAt : null;
    return {
      state: entry.state,
      since: entry.since === null ? null : new Date(entry.since).toISOString(),
      lastDataAt: lastDataAt === null ? null : new Date(lastDataAt).toISOString(),
      error: entry.error === null ? null : { code: entry.error.code, message: formatErrorMessage(entry.error.code, entry.error.params) },
    };
  }

  /**
   * Cuts every stream and waits for them to end, at most `deadlineMs`
   * (DeviceSupervisor shutdown). An open stream never ends by itself: a
   * `fetch` left reading one keeps the process — and `bun test` — alive.
   */
  shutdown(deadlineMs: number): Promise<boolean> {
    const stopped = this.work.stop({ deadlineMs });
    for (const entry of this.entries.values()) if (entry.stream) this.cut(entry.stream, 'stopped');
    return stopped;
  }

  private open(device: RuntimeDevice, entry: Entry): void {
    let client: IsapiClient;
    try {
      client = this.clients.streamClientOf(device);
    } catch {
      // Password under another PIN_MASTER_KEY: DeviceConnections reports it.
      return;
    }
    const stream: Stream = { key: connectionKey(device), abort: new AbortController(), openedAt: null, lastDataAt: Date.now(), cut: null };
    const started = this.work.run(() => this.run(device, entry, stream, client));
    if (!started) return;
    entry.stream = stream;
    if (entry.state !== 'pollOnly') this.setState(entry, 'connecting', entry.error);
    const running = started.finally(() => {
      if (entry.stream === stream) entry.stream = null;
      if (entry.running === running) entry.running = null;
    });
    entry.running = running;
  }

  private async run(device: RuntimeDevice, entry: Entry, stream: Stream, client: IsapiClient): Promise<void> {
    try {
      let opened: IsapiStream;
      try {
        opened = await client.openStream({
          method: 'POST',
          path: SUBSCRIBE_EVENT_PATH,
          body: subscribeEventBody(this.settings.heartbeatSeconds),
          contentType: 'application/xml',
          signal: stream.abort.signal,
        });
      } catch (error) {
        await this.openFailed(device, entry, stream, error);
        return;
      }
      await this.consume(device, entry, stream, opened);
    } catch (error) {
      // Not the device (handled above): the database, while recording a
      // refused password. The stream is retried like a broken one.
      this.throttled.error('job', 'Device event stream failed', error instanceof Error ? error.stack : String(error));
      this.retryLater(entry);
    }
  }

  /** Reads the stream until it ends or is cut; every event in it is a signal to search. */
  private async consume(device: RuntimeDevice, entry: Entry, stream: Stream, opened: IsapiStream): Promise<void> {
    stream.openedAt = Date.now();
    stream.lastDataAt = stream.openedAt;
    entry.error = null;
    this.setState(entry, 'live', null);
    this.events.streamChanged(device.id, true);

    // Pictures (step 102) are buffered only while the device's photos are on —
    // asked per part, so a switch changed while the stream is open applies at
    // once. The part limit is the photo's: a textual part over 64 KB is as
    // much a runaway as before, only bounded higher.
    const multipart = {
      boundary: opened.boundary,
      keep: (head: MultipartPartHead) =>
        isTextualPart(head) || (isPicturePart(head) && this.photos.keepsPictures(device.id)),
      limits: { maxPartBytes: Math.max(DEFAULT_MULTIPART_LIMITS.maxPartBytes, this.photos.maxPhotoBytes) },
    };
    // A picture belongs to the event right before it (recon: `Content-ID:
    // pictureImage` follows the event's JSON part).
    let lastEvent: StreamEvent | null = null;
    let failure: unknown = null;
    try {
      for await (const part of readMultipart(this.watched(opened.chunks(), stream), multipart)) {
        this.connections.noteAlive(device.id, stream.lastDataAt);
        const message = parseStreamPart(part);
        if (message.kind === 'event') this.events.signal(device.id, message.serialNo);
        if (message.kind === 'heartbeat' && message.time !== null) this.clocks.noteHeartbeat(device.id, message.time);
        if (message.kind === 'picture' && lastEvent !== null) await this.photos.accept(device.id, lastEvent, message.jpeg);
        if (message.kind === 'call') this.centerCall(device.id, message.cmdType, message.current);
        lastEvent = message.kind === 'event' ? message : null;
      }
    } catch (error) {
      failure = error;
    } finally {
      this.events.streamChanged(device.id, false);
    }

    if (stream.cut === 'stopped' || this.work.isStopped) {
      this.setState(entry, 'off', null);
      return;
    }
    if (failure !== null && !(failure instanceof IsapiError)) {
      // Not multipart after all (MultipartError): reopening would get the same.
      this.unavailable(device, entry, { code: 'device.badResponse', params: paramsOf(device) });
      return;
    }
    // Reopen after a pause. F-KD-3323PMC often closes the stream itself after a
    // face pass («Сеть отключена» 2/0x27 in its log) — iVMS just reopens; we
    // must not treat that as «связь потеряна».
    const livedMs = Date.now() - (stream.openedAt ?? Date.now());
    const why = `${endReason(stream, failure)} after ${Math.round(livedMs / 1000)} s`;
    const lineBroken =
      failure instanceof IsapiError &&
      (failure.kind === 'network' || failure.kind === 'timeout' || failure.kind === 'tls');
    // Silent cut: heartbeats already stopped → ordinary liveness is due.
    // Clean close by the terminal: reconnect only. Poking deviceInfo while the
    // NIC recovers after a face made the status flicker (2026-12-09 live test).
    if (lineBroken) this.connections.noteTrouble(device.id);

    if (failure === null && stream.cut === null && livedMs >= this.settings.stableAfterMs) {
      // Routine terminal close after a long-lived stream — reopen on the next tick.
      entry.failures = 0;
      entry.nextAt = 0;
      this.setState(entry, 'connecting', entry.error, why);
      return;
    }
    if (livedMs >= this.settings.stableAfterMs) entry.failures = 0;
    this.retryLater(entry, why);
  }

  /** The bytes of the stream, each chunk noted as a sign of life for the watchdog. */
  private async *watched(chunks: AsyncIterable<Uint8Array>, stream: Stream): AsyncGenerator<Uint8Array, void, undefined> {
    for await (const chunk of chunks) {
      stream.lastDataAt = Date.now();
      yield chunk;
    }
  }

  private async openFailed(device: RuntimeDevice, entry: Entry, stream: Stream, error: unknown): Promise<void> {
    if (stream.cut === 'stopped' || this.work.isStopped) {
      this.setState(entry, 'off', null);
      return;
    }
    if (!(error instanceof IsapiError)) throw error;
    if (error.kind === 'authFailed') {
      // One refusal stops every client of the device; whoever got it records it (ADR-0012).
      await this.connections.recordAuthFailure(device);
      this.setState(entry, 'off', null);
      return;
    }
    if (error.kind === 'authStopped') {
      // The lane's client got the refusal; the device leaves the runtime on the next tick.
      this.setState(entry, 'off', null);
      entry.nextAt = Date.now() + this.settings.backoffMaxMs;
      return;
    }
    if (error.subStatusCode === 'deployExceedMax') {
      // No free subscription — one per IP address on F-KD-3323PMC, not just five
      // in all (ADR-0011, п. 8). Mostly our own previous subscription the
      // terminal has not let go of yet: the server restarted or the line broke
      // without a FIN, and the terminal frees it when its heartbeat fails. Not
      // a refusal for good — reopened on the backoff, not after
      // unavailableRetryMs: a stream lost for minutes is minutes without photos.
      entry.error = { code: 'device.subscriptionsTaken', params: paramsOf(device) };
      this.retryLater(entry);
      return;
    }
    const reason = toDeviceException(error, { id: device.id, name: device.name, address: addressOf(device) });
    const status: StatusError = { code: reason.code, params: stringParams(reason.params) };
    const passing =
      error.errorClass === 'transient' ||
      error.errorClass === 'unknownOutcome' ||
      error.kind === 'timeout' ||
      error.kind === 'network' ||
      error.kind === 'tls' ||
      error.kind === 'authExpired' ||
      error.kind === 'aborted';
    if (passing) {
      // Busy, the line, the certificate (DeviceConnections checks it) — try again.
      entry.error = status;
      this.retryLater(entry);
      return;
    }
    this.unavailable(device, entry, status);
  }

  private unavailable(device: RuntimeDevice, entry: Entry, error: StatusError): void {
    entry.failures = 0;
    entry.nextAt = Date.now() + this.settings.unavailableRetryMs;
    this.setState(entry, 'pollOnly', error);
  }

  /** `why` — how a live stream ended, for the log line of its loss. */
  private retryLater(entry: Entry, why?: string): void {
    entry.failures += 1;
    entry.nextAt = Date.now() + backoffDelayMs(entry.failures, this.settings);
    this.setState(entry, 'connecting', entry.error, why);
  }

  /** Ошибка подписчика не рвёт поток событий. */
  private centerCall(deviceId: string, cmdType: CenterCallCommand, current: boolean | null): void {
    for (const listener of this.callListeners) {
      try {
        listener(deviceId, cmdType, current);
      } catch (error) {
        this.logger.warn(`Device ${deviceId}: center call listener failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  private cut(stream: Stream, why: Cut): void {
    if (stream.cut !== null) return;
    stream.cut = why;
    stream.abort.abort();
  }

  private setState(entry: Entry, state: DeviceEventStreamState, error: StatusError | null, why?: string): void {
    const changed = entry.state !== state || entry.error?.code !== error?.code;
    const previous = entry.state;
    if (entry.state !== state) entry.since = Date.now();
    entry.state = state;
    entry.error = error;
    if (!changed) return;
    // Transitions that tell something (plan, «Логи»): the stream came up, was
    // lost, or is refused. Not "connecting" from "off" and not "off" — those
    // follow the connection state, which DeviceConnections already logs.
    const worth = state === 'live' || state === 'pollOnly' || (state === 'connecting' && previous === 'live');
    if (!worth) return;
    const details = [error?.code, why].filter((part) => part !== undefined).join(', ');
    this.logger.log(`Device ${entry.deviceId} event stream ${state}${details ? ` (${details})` : ''}`);
  }

  private entryOf(deviceId: string): Entry {
    let entry = this.entries.get(deviceId);
    if (!entry) {
      entry = { deviceId, stream: null, running: null, failures: 0, nextAt: 0, state: 'off', since: null, error: null };
      this.entries.set(deviceId, entry);
    }
    return entry;
  }
}

/**
 * How a live stream ended, for the log: who closed it tells the terminal's
 * fault from the line's. F-KD-3323PMC closes it itself when its network drops
 * for a moment after a face pass (2026-10-06: «Сеть отключена» 2/0x27 in its
 * own log, also with no subscription open).
 */
function endReason(stream: Stream, failure: unknown): string {
  if (stream.cut === 'silent') return 'silent, cut by the watchdog';
  if (failure instanceof IsapiError) return `connection lost (${failure.kind})`;
  return 'closed by the device';
}

function paramsOf(device: Pick<RuntimeDevice, 'id' | 'name'>): Record<string, string> {
  return { name: device.name, deviceId: device.id };
}

function stringParams(params: Readonly<Record<string, unknown>> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(params ?? {})) out[key] = String(value);
  return out;
}
