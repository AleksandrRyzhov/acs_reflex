/**
 * The terminal's event stream, `subscribeEvent` (step 101; stage2 plan,
 * «События устройств»; ADR-0011, п. 8). Pure: the subscription body and what
 * one part of the stream means. For events the stream is a SIGNAL only — no
 * row comes from it; the search by cursor (DeviceEvents) stays the one writer
 * of the journal `events`. The one thing kept from it is the passage photo (step
 * 102): the terminal sends it nowhere else.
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
 * - `heartbeat` — the terminal is alive, nothing new. `time` is its clock when
 *                 it sent the heartbeat (`dateTime`, whole seconds with an
 *                 offset; recon `stream/subscribe-part-041/042`: heartbeats
 *                 10 s apart carry times 10 s apart): DeviceClocks notices a
 *                 drifting clock by it between the hourly checks;
 * - `event`     — an access controller event: search the log. `serialNo` is
 *                 the number it got in the log (`null` — unreadable): a
 *                 search that ends below it means the log is written late.
 *                 The code and the device time (`dateTime`, the time of the
 *                 event itself, also for events re-sent on connect — recon
 *                 `stream/alert-part-*`) place the picture that may follow;
 * - `picture`   — the JPEG of the event just before it (step 102, ADR-0017):
 *                 with `uploadVerificationPic` the terminal sends it as the
 *                 next part, `name="Picture"`, `Content-Type: image/jpeg`
 *                 (recon `stream-pictures.log.md`). Only when the stream kept it;
 * - `call`      — the «Центр» button (step 178; recon 173, Д2–Д3): a
 *                 `voiceTalkEvent` with `target.unitType: "center"`, no
 *                 `serialNo`. Not a journal event: the cursor and `events` are
 *                 not touched (its log line `5/0x33` comes as an ordinary
 *                 event). `current` — `currentEvent`: `false` is re-sent on
 *                 connect, `null` — absent (not seen on a re-sent part yet);
 * - `other`     — the subscription answer, other event types, parts not
 *                 kept, anything unreadable. Still data for the watchdog.
 */
export type StreamMessage =
  | { kind: 'heartbeat'; time: string | null }
  | { kind: 'event'; serialNo: bigint | null; major: number | null; minor: number | null; time: string | null }
  | { kind: 'picture'; jpeg: Uint8Array }
  | { kind: 'call'; cmdType: CenterCallCommand; current: boolean | null }
  | { kind: 'other' };

/** What the terminal says of a «Центр» call: rang, or the visitor gave up / nobody answered in ~60 s. */
export type CenterCallCommand = 'request' | 'cancel';

/** A picture part: its body is buffered only when the stream's `keep` asks for it. */
export function isPicturePart(part: Pick<MultipartPart, 'contentType'>): boolean {
  return part.contentType === 'image/jpeg';
}

export function parseStreamPart(part: MultipartPart): StreamMessage {
  if (part.body === null) return { kind: 'other' };
  if (isPicturePart(part)) return isJpeg(part.body) ? { kind: 'picture', jpeg: part.body } : { kind: 'other' };
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(part.body));
  } catch {
    // The XML subscription answer, or a broken part: not a signal either way.
    return { kind: 'other' };
  }
  if (!isRecord(body) || typeof body.eventType !== 'string') return { kind: 'other' };
  const type = body.eventType.toLowerCase();
  if (type === 'heartbeat') return { kind: 'heartbeat', time: typeof body.dateTime === 'string' ? body.dateTime : null };
  if (type === 'voicetalkevent') return centerCallOf(body.VoiceTalkEvent);
  if (type !== 'accesscontrollerevent') return { kind: 'other' };
  const event = isRecord(body.AccessControllerEvent) ? body.AccessControllerEvent : {};
  const serial = integerOf(event.serialNo);
  return {
    kind: 'event',
    serialNo: serial !== null && serial >= 1 ? BigInt(serial) : null,
    major: codeOf(event.majorEventType),
    minor: codeOf(event.subEventType),
    time: typeof body.dateTime === 'string' ? body.dateTime : null,
  };
}

/** Only «Центр» `request`/`cancel`: other targets and commands are not ours (callStatus is always idle, recon 173). */
function centerCallOf(value: unknown): StreamMessage {
  if (!isRecord(value) || !isRecord(value.target) || value.target.unitType !== 'center') return { kind: 'other' };
  if (value.cmdType !== 'request' && value.cmdType !== 'cancel') return { kind: 'other' };
  return { kind: 'call', cmdType: value.cmdType, current: typeof value.currentEvent === 'boolean' ? value.currentEvent : null };
}

function integerOf(value: unknown): number | null {
  const number = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(number) ? number : null;
}

// major/minor are smallint in events; anything else is no code.
function codeOf(value: unknown): number | null {
  const number = integerOf(value);
  return number !== null && number >= 0 && number <= 32767 ? number : null;
}

/** SOI marker: a part that says JPEG but is not one is not written to disk. */
function isJpeg(bytes: Uint8Array): boolean {
  return bytes.length > 2 && bytes[0] === 0xff && bytes[1] === 0xd8;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
