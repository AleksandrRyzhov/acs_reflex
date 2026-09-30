import { AppException, type ErrorCode } from '@reflex/shared';
import type { IsapiError } from '../isapi/isapi-errors';

/** What the operator knows the device by — goes into the message and `params`. */
export interface DeviceLabel {
  readonly id: string;
  readonly name: string;
  /** `host` or `host:port`, as the operator entered it. */
  readonly address: string;
}

/**
 * Turns a transport failure into the `device.*` code the UI shows (ADR-0012:
 * the transport classifies, the codes for people are built on top of it).
 *
 * Only for operations an operator waits on — probe, capture, door control.
 * Background work (sync, event intake) decides by `errorClass` and never
 * throws these at anyone.
 *
 * Params carry the device id (the UI links to the device) and nothing from the
 * exchange except the device's own status code: IsapiError is already free of
 * bodies, query strings and Authorization, and it is attached as `cause`,
 * which reaches the log but not the response.
 */
export function toDeviceException(error: IsapiError, device: DeviceLabel): AppException {
  const params = { name: device.name, deviceId: device.id };
  const raise = (code: ErrorCode, extra: Record<string, string> = {}): AppException =>
    new AppException(code, { ...params, ...extra }, { cause: error });

  switch (error.kind) {
    case 'authFailed':
      return raise('device.authFailed');
    case 'authStopped':
      return raise('device.authStopped');
    case 'authProtocol':
      return raise('device.authProtocol');
    // The terminal keeps dropping nonces mid-exchange — not a password problem, try later.
    case 'authExpired':
      return raise('device.busy');
    case 'timeout':
      return raise('device.timeout');
    // Aborted = server shutdown cut the request; for the waiting operator it is the same as no answer.
    case 'network':
    case 'aborted':
      return raise('device.unreachable', { address: device.address });
    case 'tls':
      return raise('device.certificateMismatch');
    case 'tooLarge':
    case 'badResponse':
      return raise('device.badResponse');
    case 'status':
      return statusException(error, raise);
    // The terminal took a deletion and reported it failed — its own refusal, without a code.
    case 'taskFailed':
      return raise('device.rejected', { reason: 'taskFailed' });
  }
}

function statusException(
  error: IsapiError,
  raise: (code: ErrorCode, extra?: Record<string, string>) => AppException,
): AppException {
  if (error.errorClass === 'transient') return raise('device.busy');
  if (error.subStatusCode === 'notSupport' || error.httpStatus === 404 || error.httpStatus === 501) {
    return raise('device.notSupported');
  }
  // The device's own code (badJsonContent, deviceUserAlreadyExist…) — an identifier,
  // not free text, so it is safe to show and useful when talking to the installer.
  const reason = error.subStatusCode ?? (error.httpStatus !== undefined ? `HTTP ${error.httpStatus}` : 'unknown');
  return raise('device.rejected', { reason });
}
