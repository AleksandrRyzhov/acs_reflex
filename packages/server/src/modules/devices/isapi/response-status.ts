/**
 * ISAPI `ResponseStatus` in both encodings (stage2 plan, «Транспорт ISAPI»;
 * ADR-0012, п. 7). The device reports the outcome in the body, and an error
 * may come with HTTP 200 — so the client reads this on every response.
 *
 * JSON (AccessControl, FDLib):
 *   { "statusCode": 6, "statusString": "Invalid Content", "subStatusCode": "badJsonContent",
 *     "errorCode": 1610612759, "errorMsg": "…" }
 * XML (System, Door, capture):
 *   <ResponseStatus version="1.0" xmlns="http://www.hikvision.com/ver10/XMLSchema">
 *     <requestURL></requestURL><statusCode>1</statusCode><statusString>OK</statusString>
 *     <subStatusCode>ok</subStatusCode></ResponseStatus>
 */
import { safeErrorMsg } from './isapi-errors';
import type { XmlElement } from './xml';

export type ResponseStatus = {
  statusCode: number;
  /**
   * Only an identifier-like token, as `errorMsg` (step 125): it reaches the
   * error message, the logs and `device.rejected {reason}`, and a terminal
   * that echoed the request there would carry its body along.
   */
  subStatusCode: string | undefined;
  errorCode: number | undefined;
  /** Only an identifier-like token — see `safeErrorMsg`. */
  errorMsg: string | undefined;
};

/** 1 OK, 7 Reboot Required; 8 Batch Operation is a success only as `allSuccess`. */
export function isSuccessStatus(status: ResponseStatus): boolean {
  if (status.statusCode === 1 || status.statusCode === 7) return true;
  return status.statusCode === 8 && status.subStatusCode === 'allSuccess';
}

function toNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) return Number(value.trim());
  return undefined;
}

function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * A JSON ResponseStatus sits at the top level of the body. Any other JSON
 * (a search result, capabilities) has no numeric `statusCode` there and gives
 * `null` — "no status in this body".
 */
export function jsonResponseStatus(parsed: unknown): ResponseStatus | null {
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  const statusCode = toNumber(record.statusCode);
  if (statusCode === undefined) return null;
  return {
    statusCode,
    subStatusCode: typeof record.subStatusCode === 'string' ? safeErrorMsg(nonEmpty(record.subStatusCode)) : undefined,
    errorCode: toNumber(record.errorCode),
    errorMsg: safeErrorMsg(record.errorMsg),
  };
}

/**
 * An XML ResponseStatus is a document whose root is `<ResponseStatus>` (under
 * either namespace — they are ignored). Any other root (`<Time>`,
 * `<DoorParam>`) gives `null`.
 */
export function xmlResponseStatus(root: XmlElement): ResponseStatus | null {
  if (root.localName !== 'ResponseStatus') return null;
  const statusCode = toNumber(root.childText('statusCode'));
  if (statusCode === undefined) return null;
  return {
    statusCode,
    subStatusCode: safeErrorMsg(nonEmpty(root.childText('subStatusCode'))),
    errorCode: toNumber(root.childText('errorCode')),
    errorMsg: safeErrorMsg(root.childText('errorMsg')?.trim()),
  };
}
