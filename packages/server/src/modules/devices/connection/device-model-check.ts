import {
  AppException,
  DEVICE_DRIVERS,
  findCatalogModel,
  matchReportedModel,
  UI_MESSAGES,
  type DeviceCatalogModel,
  type DeviceIdentity,
  type DeviceModelCheckState,
} from '@reflex/shared';

export type ReportedModelCheck = 'ok' | { mismatch: DeviceCatalogModel } | 'notSupported';

/**
 * What the device reports against the model chosen at creation (ADR-0046,
 * п. 7): the reported model is looked up among the entries of the device's
 * driver. A key unknown to this release (a rollback) has no driver — every
 * driver is searched then, and nothing is `ok`.
 */
export function checkReportedModel(
  device: { catalogModel: string },
  identity: Pick<DeviceIdentity, 'model'>,
): ReportedModelCheck {
  const reported = identity.model ?? '';
  const expected = findCatalogModel(device.catalogModel);
  const drivers = expected ? [expected.driver] : DEVICE_DRIVERS;
  for (const driver of drivers) {
    const matched = matchReportedModel(driver, reported);
    if (matched === null) continue;
    return matched.key === device.catalogModel ? 'ok' : { mismatch: matched };
  }
  return 'notSupported';
}

/** The check of the stored `model` for the API (`DeviceItem.modelCheck`); `null` — not read yet. */
export function modelCheckState(device: { catalogModel: string; model: string | null }): DeviceModelCheckState | null {
  if (device.model === null) return null;
  const check = checkReportedModel(device, device);
  return typeof check === 'string' ? check : 'mismatch';
}

/**
 * The refusal of a probe or an adoption whose terminal is not the chosen
 * model: `modelMismatch` (409) or `modelNotSupported` (422). `null` — it is.
 */
export function modelCheckRefusal(
  device: { id: string; name: string; catalogModel: string },
  identity: Pick<DeviceIdentity, 'model'>,
): AppException | null {
  const check = checkReportedModel(device, identity);
  if (check === 'ok') return null;
  const params = { name: device.name, deviceId: device.id };
  // '—': a terminal that does not report its model at all.
  if (check === 'notSupported') {
    return new AppException('device.modelNotSupported', { ...params, model: identity.model?.trim() || '—' });
  }
  const expected = findCatalogModel(device.catalogModel);
  return new AppException('device.modelMismatch', {
    ...params,
    expected: expected ? UI_MESSAGES.devices.catalogModelLabel(expected) : device.catalogModel,
    actual: UI_MESSAGES.devices.catalogModelLabel(check.mismatch),
  });
}
