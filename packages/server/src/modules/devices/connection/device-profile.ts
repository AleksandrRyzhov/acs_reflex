/**
 * What the probe reads from a terminal (step 92): identity and a capability
 * summary for the operator.
 *
 * Only the summary — the full `device_capabilities` row (template range, name
 * limit, event page size, door ranges…) is read and stored by the connection
 * runtime on every connect (step 94). A partial row written here would carry
 * a `firmware_version` and so look complete to it.
 */
import type { DeviceCapabilitySummary, DeviceIdentity } from '@reflex/shared';
import type { IsapiClient } from '../isapi/isapi-client';
import { IsapiError } from '../isapi/isapi-errors';
import type { XmlElement } from '../isapi/xml';

export type DeviceProfile = {
  identity: DeviceIdentity;
  capabilities: DeviceCapabilitySummary;
};

/** Parts of the resources the summary is built from; `null` — the device does not have it. */
export type CapabilitySources = {
  /** `/ISAPI/AccessControl/capabilities` (XML): the `isSupport…` flags. */
  accessControl: XmlElement | null;
  /** `/ISAPI/AccessControl/UserInfo/capabilities` (JSON). */
  userInfo: unknown;
  /** `/ISAPI/AccessControl/CardInfo/capabilities` (JSON). */
  cardInfo: unknown;
  /** `/ISAPI/Intelligent/FDLib/capabilities` (JSON). */
  faceLibrary: unknown;
};

function nonEmpty(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

export function parseDeviceIdentity(deviceInfo: XmlElement): DeviceIdentity {
  return {
    model: nonEmpty(deviceInfo.childText('model')),
    serialNumber: nonEmpty(deviceInfo.childText('serialNumber')),
    macAddress: nonEmpty(deviceInfo.childText('macAddress')),
    firmwareVersion: nonEmpty(deviceInfo.childText('firmwareVersion')),
  };
}

/** Walks a JSON path; anything unexpected is `undefined`, not an exception. */
function at(value: unknown, ...path: string[]): unknown {
  let current = value;
  for (const key of path) {
    if (typeof current !== 'object' || current === null) return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

function positiveInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null;
}

export function summarizeCapabilities(sources: CapabilitySources): DeviceCapabilitySummary {
  const flag = (name: string) => sources.accessControl?.childText(name)?.trim() === 'true';
  return {
    maxPersons: positiveInt(at(sources.userInfo, 'UserInfo', 'maxRecordNum')),
    maxCards: positiveInt(at(sources.cardInfo, 'CardInfo', 'maxRecordNum')),
    maxFaces: positiveInt(at(sources.faceLibrary, 'FDRecordDataMaxNum')),
    cards: flag('isSupportCardInfo'),
    faces: flag('isSupportFDLib'),
    events: flag('isSupportAcsEvent'),
    captureFace: flag('isSupportCaptureFace'),
    captureCard: flag('isSupportCaptureCardInfo'),
    doorControl: flag('isSupportRemoteControlDoor'),
  };
}

/**
 * A resource the device does not have answers 404 / `notSupport` (recon В1);
 * for an optional resource that is "no", not a failed probe.
 */
function isMissing(error: unknown): boolean {
  return (
    error instanceof IsapiError &&
    error.kind === 'status' &&
    (error.subStatusCode === 'notSupport' || error.httpStatus === 404 || error.httpStatus === 501)
  );
}

async function optional<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}

/**
 * Five GETs, one at a time: the whole read is one DeviceLane task, and a task
 * holds the device's one request in flight. `deviceInfo` goes first and is
 * the only mandatory one: it is also the password check. `signal` is the
 * lane's — shutdown cuts the read short.
 */
export async function readDeviceProfile(client: IsapiClient, signal?: AbortSignal): Promise<DeviceProfile> {
  const get = (path: string) => client.request({ method: 'GET', path, timeout: 'probe', signal });

  const identity = parseDeviceIdentity((await get('/ISAPI/System/deviceInfo')).xml());
  const accessControl = await optional(async () => (await get('/ISAPI/AccessControl/capabilities')).xml());
  // `?format=json` on JSON resources always: FDLib without it is 404 (ADR-0011, п. 2).
  const userInfo = await optional(async () => (await get('/ISAPI/AccessControl/UserInfo/capabilities?format=json')).json());
  const cardInfo = await optional(async () => (await get('/ISAPI/AccessControl/CardInfo/capabilities?format=json')).json());
  const faceLibrary = await optional(async () => (await get('/ISAPI/Intelligent/FDLib/capabilities?format=json')).json());

  return { identity, capabilities: summarizeCapabilities({ accessControl, userInfo, cardInfo, faceLibrary }) };
}
