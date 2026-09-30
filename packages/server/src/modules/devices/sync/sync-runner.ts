import type { RuntimeDevice } from '../devices.repository';

/** Why a round was asked for — for the runner's progress and for tests. */
/** `deep` — the full round after a deep reconcile of the night or of the operator (step 117); `operator` — «Синхронизировать» (step 118). */
export type SyncReason = 'signal' | 'connected' | 'safety' | 'deep' | 'operator';

/** What SyncTrigger asks one device's round to cover. */
export type SyncRequest = {
  readonly reason: SyncReason;
  /**
   * `all` — everyone and every template on the device; `personas` — the
   * targeted reconcile of these employees only (ADR-0019, п. 6).
   */
  readonly scope: { readonly kind: 'all' } | { readonly kind: 'personas'; readonly personaIds: readonly string[] };
  /**
   * Employees from the latest signals — the round serves them first (plan,
   * «Когда запускается сверка»): a revocation must not wait behind a full
   * reconcile of 5000 people. Also set with `all`.
   */
  readonly hot: readonly string[];
};

/**
 * What a round tells the trigger about the next one (step 112):
 * - `done` — nothing more to do now: the device converged, or what is left
 *   waits for something outside the round (a person's pause after a refusal,
 *   a paused kind of work, the device's status) — the next signal or the
 *   safety round comes back to it;
 * - `more` — the round was cut by its budget and made progress: the next one
 *   goes at once, with whatever came in meanwhile merged in (plan, «Раунды»:
 *   «раунд ограничен…, затем сверка заново»);
 * - `retry` — the terminal failed transiently (busy, dropped, timed out): the
 *   same again after `afterMs`, the device's backoff.
 */
export type SyncOutcome =
  | { readonly kind: 'done' }
  | { readonly kind: 'more' }
  | { readonly kind: 'retry'; readonly afterMs: number };

/**
 * One round of one device: reconcile, plan, write through the lane (stage2
 * plan, «Раунды»). A port: the trigger decides when, the round — what and
 * how. Implemented by the sync executor (step 112).
 *
 * ONE round per call, never «until converged»: the trigger runs one round per
 * device at a time, and whatever comes in during a call — a revocation — waits
 * for it to end. A first upload of 5000 people is hundreds of calls a few
 * seconds each, with the revocation merged in between (ADR-0019, п. 13).
 *
 * The runner owns its failures: a device error is its state and its backoff
 * (step 112), not the trigger's. A rejection reaching the trigger is logged,
 * and the request is kept for the next start — nothing asked is dropped.
 */
export interface DeviceSyncRunner {
  run(device: RuntimeDevice, request: SyncRequest): Promise<SyncOutcome>;
}

/** DI token — an interface does not exist at run time. */
export const DEVICE_SYNC_RUNNER = Symbol('DEVICE_SYNC_RUNNER');
