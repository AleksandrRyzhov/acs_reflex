import type { RuntimeDevice } from '../devices.repository';

/** Why a round was asked for — for the runner's progress and for tests. */
export type SyncReason = 'signal' | 'connected' | 'safety';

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
 * One round of one device: reconcile, plan, write through the lane (stage2
 * plan, «Раунды»). A port: the trigger decides when, the round — what and
 * how. Implemented by the sync executor (step 112).
 *
 * The runner owns its failures: a device error is its state and its backoff
 * (step 112), not the trigger's. A rejection reaching the trigger is logged,
 * and the request is kept for the next start — nothing asked is dropped.
 */
export interface DeviceSyncRunner {
  run(device: RuntimeDevice, request: SyncRequest): Promise<void>;
}

/** DI token — an interface does not exist at run time. */
export const DEVICE_SYNC_RUNNER = Symbol('DEVICE_SYNC_RUNNER');

/**
 * Until the executor exists (steps 110–112) a round has nothing to write
 * with; the trigger's timing is already in place and tested on its own.
 */
export const IDLE_SYNC_RUNNER: DeviceSyncRunner = {
  run: async () => undefined,
};
