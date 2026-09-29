/**
 * The terminal's event stream, `subscribeEvent` (step 101; stage2 plan,
 * «События устройств»; ADR-0011, п. 8). Pure: the subscription body and what
 * one part of the stream means. The stream is a SIGNAL only — nothing read
 * here is stored; the search by cursor (DeviceEvents) stays the one writer.
 *
 * What the terminal sends (recon `stream-subscribe.log.md`, samples in
 * `stream/subscribe-part-*`): first an XML `SubscribeEventResponse`, then JSON
 * `EventNotificationAlert` parts — `eventType: "AccessControllerEvent"` with
 * `serialNo`, or `eventType: "heartBeat"` every `heartbeat` seconds (asked 10,
 * came 10–18).
 */
import type { MultipartPart } from '../isapi/multipart';

export const SUBSCRIBE_EVENT_PATH = '/ISAPI/Event/notification/subscribeEvent';

/**
 * `channelMode` and `eventMode` are required: without them the terminal
 * answers 400 MessageParametersLack (recon `stream/subscribe-response.xml`).
 * `all` — every event type: the stream decides only "search now", and a
 * narrower list would have to follow the catalog.
 */
export function subscribeEventBody(heartbeatSeconds: number): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<SubscribeEvent version="2.0" xmlns="http://www.isapi.org/ver20/XMLSchema">
<heartbeat>${heartbeatSeconds}</heartbeat>
<channelMode>all</channelMode>
<eventMode>all</eventMode>
</SubscribeEvent>`;
}

/**
 * - `heartbeat` — the terminal is alive, nothing new;
 * - `event`     — an access controller event: search the log. `serialNo` is
 *                 the number it got in the log (`null` — unreadable): a
 *                 search that ends below it means the log is written late;
 * - `other`     — the subscription answer, other event types, binary parts,
 *                 anything unreadable. Still data for the watchdog.
 */
export type StreamMessage = { kind: 'heartbeat' } | { kind: 'event'; serialNo: bigint | null } | { kind: 'other' };

export function parseStreamPart(part: MultipartPart): StreamMessage {
  if (part.body === null) return { kind: 'other' };
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(part.body));
  } catch {
    // The XML subscription answer, or a broken part: not a signal either way.
    return { kind: 'other' };
  }
  if (!isRecord(body) || typeof body.eventType !== 'string') return { kind: 'other' };
  const type = body.eventType.toLowerCase();
  if (type === 'heartbeat') return { kind: 'heartbeat' };
  if (type !== 'accesscontrollerevent') return { kind: 'other' };
  const event = body.AccessControllerEvent;
  return { kind: 'event', serialNo: isRecord(event) ? serialNoOf(event.serialNo) : null };
}

function serialNoOf(value: unknown): bigint | null {
  const number = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(number) && number >= 1 ? BigInt(number) : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
