import { createHash } from 'node:crypto';
import { AppException, UI_MESSAGES, faceRejectReasonOf } from '@reflex/shared';
import { toDeviceException, type DeviceLabel } from '../connection/device-errors';
import { TerminalFaceUnavailable } from '../faces/terminal-faces';
import { IsapiError } from '../isapi/isapi-errors';
import type { DesiredPersona, PersonaFailure } from './device-sync.repository';

/**
 * What the sync executor does with a failed write (step 112; stage2 plan,
 * «Транспорт ISAPI», classes a–e; ADR-0011, п. 6; ADR-0012). Pure: the
 * executor does the writing and the waiting.
 */

/** DI token of the executor's timing and batches (plan, «Эксплуатация»: constants with DI tokens). */
export const DEVICE_SYNC_EXECUTOR_SETTINGS = Symbol('DEVICE_SYNC_EXECUTOR_SETTINGS');

export type SyncExecutorSettings = {
  /** Applied rows per transaction (plan, «Раунды»: «пачками ≤ 20 строк»). */
  appliedBatchSize: number;
  /** The device's pause after a transient failure, doubled per failure in a row… */
  backoffInitialMs: number;
  /** …up to this — the reconnect backoff of the connection (step 94) has the same ceiling. */
  backoffMaxMs: number;
  /**
   * A person the terminal refused because another record holds what it needs
   * (class b) waits this long. Fixed, not growing: the holder is freed by the
   * rounds that follow in seconds, and there is no attempt counter to grow by
   * — `device_personas` keeps the last error, not a history.
   */
  conflictRetryMs: number;
  /**
   * Отказ в фото, которое терминалы уже принимали, — сбой терминала (разовый
   * `SubpicAnalysisModelingError` на том же файле): лицо отправляется снова
   * через эту паузу, удваиваясь с каждым отказом подряд…
   */
  faceRetryInitialMs: number;
  /** …до этой: терминал, который так и не принимает файл, получает его раз в час, а не каждые полминуты. */
  faceRetryMaxMs: number;
  /**
   * A kind of work the terminal refused as a whole (class c: full, not
   * supported) is paused this long — or until the device connects again,
   * whichever is first. The safety round's interval: sooner is pointless for a
   * full terminal, and an operator who freed it can reconnect it.
   */
  devicePauseMs: number;
};

export const DEFAULT_SYNC_EXECUTOR_SETTINGS: SyncExecutorSettings = {
  appliedBatchSize: 20,
  backoffInitialMs: 1_000,
  backoffMaxMs: 60_000,
  conflictRetryMs: 30_000,
  faceRetryInitialMs: 30_000,
  faceRetryMaxMs: 60 * 60_000,
  devicePauseMs: 5 * 60_000,
};

/**
 * - `person` — the refusal is about this person (a — our data, b — someone
 *   else holds it): recorded at the pair (device, person), the round goes on;
 * - `pause`  — about the device (c): this kind of work stops on it, the rest
 *   goes on — a full terminal still takes deletions;
 * - `stop`   — the password (c, too): the connection owns it (step 94), the
 *   round ends and its device leaves the trigger on the next tick;
 * - `retry`  — transient (d) or unknown outcome of a write (e): the round
 *   ends, the same again after the device's backoff. Every write is
 *   idempotent (ADR-0011), so «again» is always safe.
 */
export type FailureAction =
  | { readonly kind: 'person'; readonly errorClass: 'data' | 'conflict' }
  | { readonly kind: 'pause' }
  | { readonly kind: 'stop' }
  | { readonly kind: 'retry' };

/**
 * A refusal of the builders (a `RangeError` from `payload/`, and a photo that
 * cannot be made into a terminal face — `TerminalFaceUnavailable`, step 114)
 * is class a: the person's data cannot be put on this terminal, repeating
 * will not help. Any
 * other non-ISAPI error is a bug and is thrown on.
 */
export function failureAction(error: unknown): FailureAction {
  if (error instanceof RangeError) return { kind: 'person', errorClass: 'data' };
  if (!(error instanceof IsapiError)) throw error;
  switch (error.errorClass) {
    case 'data':
    case 'conflict':
      return { kind: 'person', errorClass: error.errorClass };
    case 'device':
      return error.kind === 'authFailed' || error.kind === 'authStopped' ? { kind: 'stop' } : { kind: 'pause' };
    case 'transient':
    case 'unknownOutcome':
      return { kind: 'retry' };
  }
}

/** The device's pause after `failures` transient failures in a row (≥ 1). */
export function syncBackoffMs(failures: number, settings: SyncExecutorSettings): number {
  const exponent = Math.min(Math.max(failures - 1, 0), 30);
  return Math.min(settings.backoffInitialMs * 2 ** exponent, settings.backoffMaxMs);
}

/**
 * What a person's write was made of — `device_personas.error_input_hash`. A
 * class-a error sticks while it is the same: the same data would be refused
 * the same way. Any change of the person on this terminal — a part, the
 * template number (the payload versions are inside the hashes) — makes it new.
 *
 * @param pinKeyId the fingerprint of the key pins are opened with
 *   (`TerminalPins.keyId`, step 115): the pin sent depends on it. A pin the key
 *   does not open is a class-a error that must not outlive the key — after a
 *   restart with the right one every sticky error is tried once more; a key
 *   changes rarely enough for that.
 */
export function syncInputHash(desired: DesiredPersona, pinKeyId: string): string {
  return createHash('sha256')
    .update([desired.userHash, desired.cardsHash, desired.faceKey ?? '', desired.templateNo, pinKeyId].join('|'))
    .digest('hex');
}

/**
 * The person is on the terminal, written without the pin: the key did not
 * open it (step 115). Not an error of the write — the error the executor
 * records for it is class a, sticky while the input and the key are the same.
 */
export function pinNotSentException(device: DeviceLabel): AppException {
  return new AppException('device.pinNotSent', { name: device.name, deviceId: device.id });
}

/**
 * The code and message kept at the pair for the operator (step 118 shows
 * them). From `toDeviceException`: device status codes only, never a body —
 * the same guarantee as the operator's own requests.
 */
export function personFailureException(error: unknown, device: DeviceLabel): AppException {
  if (error instanceof IsapiError) return toDeviceException(error, device);
  // The photo could not be made into a face for the terminal (step 114): the
  // operator is told what to do about it, not a code of the builders.
  if (error instanceof TerminalFaceUnavailable) {
    const params = { name: device.name, deviceId: device.id, maxKb: Math.floor(error.maxBytes / 1024) };
    return new AppException(error.reason === 'needsVips' ? 'device.faceNeedsVips' : 'device.faceNotPrepared', params);
  }
  // The builders refused before anything was sent — the device never saw it.
  return new AppException('device.rejected', { name: device.name, deviceId: device.id, reason: 'invalidPayload' });
}

/**
 * The terminal took the photo and refused it (`FDSetUp`, class a): no face
 * found, poor quality, a picture it cannot read. Not the device, not the
 * moment — this photo; the person's other parts are on the terminal. The
 * photo gets the mark «не подходит» (`PhotoVerdicts`), the pair keeps this
 * error. `null` — any other failure: a conflict (the same face on another
 * person), a transient one, ours.
 */
export function faceRefusalCode(error: unknown): { readonly code: string | null } | null {
  if (!(error instanceof IsapiError) || error.kind !== 'status' || error.errorClass !== 'data') return null;
  return { code: error.subStatusCode ?? null };
}

/**
 * The error kept at the pair for a refused photo — with the reason in words
 * (`UI_MESSAGES.photoCheck.reasons`) and the terminal's code for support.
 */
export function faceRejectedException(code: string | null, device: DeviceLabel): AppException {
  return new AppException('device.faceRejected', {
    name: device.name,
    deviceId: device.id,
    reason: UI_MESSAGES.photoCheck.reasons[faceRejectReasonOf(code)],
    code: code ?? '—',
  });
}

/** Ошибка пары при отказе в уже принятом фото: не приговор, а «повторим» (`device.faceRetrying`). */
export function faceRetryingException(code: string | null, device: DeviceLabel): AppException {
  return new AppException('device.faceRetrying', { name: device.name, deviceId: device.id, code: code ?? '—' });
}

const FACE_RETRYING = 'device.faceRetrying';

/**
 * Пауза после прошлого отказа в уже принятом фото — у пар, чья записанная
 * ошибка именно такая. Счётчика попыток в `device_personas` нет: пауза
 * восстанавливается из самой строки — `retry_at` минус `updated_at` (момент
 * записи ошибки). Строку между отказами ничто другое не трогает: человек,
 * ждущий повтора, в раунды не попадает.
 */
export function previousFaceRetries(failures: readonly PersonaFailure[]): Map<string, number> {
  const result = new Map<string, number>();
  for (const failure of failures) {
    if (failure.errorCode !== FACE_RETRYING || failure.retryAt === null) continue;
    result.set(failure.personaId, Math.max(failure.retryAt.getTime() - failure.updatedAt.getTime(), 0));
  }
  return result;
}

/**
 * Следующая пауза: первая — `faceRetryInitialMs`, дальше вдвое больше прошлой,
 * не больше `faceRetryMaxMs`. Восстановленная пауза короче настоящей на время
 * от отказа до записи пачки раунда — поэтому прошлой считается ступень ряда
 * `initial·2ᵏ`, которой восстановленная не больше.
 */
export function nextFaceRetryMs(previousMs: number | undefined, settings: SyncExecutorSettings): number {
  const { faceRetryInitialMs: initial, faceRetryMaxMs: max } = settings;
  if (previousMs === undefined) return Math.min(initial, max);
  let step = initial;
  while (step < previousMs && step < max) step *= 2;
  return Math.min(step * 2, max);
}
