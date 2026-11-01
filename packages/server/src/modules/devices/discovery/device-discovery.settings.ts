/** DI token of the discovery limits — tests shorten the window. */
export const DEVICE_DISCOVERY_SETTINGS = Symbol('DEVICE_DISCOVERY_SETTINGS');

export type DeviceDiscoverySettings = {
  /** How long answers are collected (ADR-0044, п. 1: ~3 s; the terminal answers in 5–100 ms, В23). */
  windowMs: number;
  /** A finished search is given to everyone who asks within this time, without a new broadcast. */
  resultTtlMs: number;
  /** More answers than this are ignored: a segment is not a fleet of thousands, a flood is. */
  maxDevices: number;
  /** A ProbeMatch is ~1.9 KiB (В24); larger datagrams are dropped unparsed. */
  maxReplyBytes: number;
};

export const DEFAULT_DEVICE_DISCOVERY_SETTINGS: DeviceDiscoverySettings = {
  windowMs: 3_000,
  resultTtlMs: 10_000,
  maxDevices: 512,
  maxReplyBytes: 16_384,
};
