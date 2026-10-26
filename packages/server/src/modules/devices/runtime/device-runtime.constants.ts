import type { MemoryProfileName } from '../../../common/memory-profile/memory-profile';

/**
 * Intervals, limits and concurrency of the device runtime (stage2 plan,
 * «Архитектура», «Эксплуатация»: "интервалы, пороги, параллельность —
 * константы с DI-токенами"). Tests override the tokens instead of waiting.
 */

/** DI token of the supervisor tick. */
export const DEVICE_SUPERVISOR_TICK_MS = Symbol('DEVICE_SUPERVISOR_TICK_MS');

/** One timer for all devices, once a second — not a setInterval per device. */
export const DEFAULT_DEVICE_SUPERVISOR_TICK_MS = 1_000;

/** DI token of the lane's aging step. */
export const DEVICE_LANE_AGING_STEP_MS = Symbol('DEVICE_LANE_AGING_STEP_MS');

/**
 * Every this long in the queue a task moves one priority up (DeviceLane).
 * 15 s: the lowest class (photos, deep reconcile) reaches event pages after
 * ~45 s of waiting — long enough that priorities still mean something, short
 * enough that a terminal busy with revocations does not stall a photo forever.
 */
export const DEFAULT_DEVICE_LANE_AGING_STEP_MS = 15_000;

/** DI token of the shutdown deadline. */
export const DEVICE_SHUTDOWN_DEADLINE_MS = Symbol('DEVICE_SHUTDOWN_DEADLINE_MS');

/**
 * How long shutdown waits for aborted device work (plan, «Эксплуатация»:
 * "дать текущим запросам ≤ 8 с"). With the pending batches flushed after it,
 * that fits systemd's TimeoutStopSec=30.
 */
export const DEFAULT_DEVICE_SHUTDOWN_DEADLINE_MS = 8_000;

/** DI token of the concurrency limits. */
export const DEVICE_RUNTIME_LIMITS = Symbol('DEVICE_RUNTIME_LIMITS');

export type DeviceRuntimeLimits = {
  /** Database work started by devices: the node-postgres pool is shared with the UI. */
  database: number;
  /** Desired-vs-applied reconciliations running at once. */
  reconcile: number;
  /** Image decoding (terminal face derivation, Bun.Image) — CPU and memory heavy on a Pi. */
  image: number;
  /** Devices uploading photos at once. */
  photoUploads: number;
};

/** Plan, «Архитектура», «Семафоры (Pi)». */
export const DEFAULT_DEVICE_RUNTIME_LIMITS: DeviceRuntimeLimits = {
  database: 4,
  reconcile: 2,
  image: 1,
  photoUploads: 4,
};

/**
 * A ~1 GB board (memory profile `small`, ADR-0039): its pool has 5 connections
 * instead of 10, so devices take 2 and leave 3 to the UI; one reconciliation and
 * two photo uploads at a time keep the request bodies in memory small.
 */
export const SMALL_DEVICE_RUNTIME_LIMITS: DeviceRuntimeLimits = {
  database: 2,
  reconcile: 1,
  image: 1,
  photoUploads: 2,
};

export function deviceRuntimeLimitsFor(profile: MemoryProfileName): DeviceRuntimeLimits {
  return profile === 'small' ? SMALL_DEVICE_RUNTIME_LIMITS : DEFAULT_DEVICE_RUNTIME_LIMITS;
}
