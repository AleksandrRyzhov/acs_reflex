/**
 * Event stream helpers of the reconnaissance CLI (steps 85, 173): opening
 * alertStream / subscribeEvent and a naive multipart splitter. Shared by
 * isapi-recon.ts (stream commands) and recon-intercom.ts (call timeline).
 */
import { client, option, type Recorder } from './recon-common';
import { DigestContext } from './recon-http';

export type Part = { at: number; headers: string; size: number; text?: string };

/**
 * Deliberately naive multipart splitter (buffers everything): enough to *see*
 * the stream for a few minutes. The real incremental parser is step 88.
 */
export class NaiveMultipart {
  private buffer = new Uint8Array(0);
  readonly parts: Part[] = [];
  readonly boundary: Uint8Array;

  constructor(boundary: string, private readonly started: number) {
    this.boundary = new TextEncoder().encode(`--${boundary}`);
  }

  push(chunk: Uint8Array): Part[] {
    const merged = new Uint8Array(this.buffer.length + chunk.length);
    merged.set(this.buffer);
    merged.set(chunk, this.buffer.length);
    this.buffer = merged;
    const found: Part[] = [];
    for (;;) {
      const first = indexOf(this.buffer, this.boundary, 0);
      if (first < 0) break;
      const second = indexOf(this.buffer, this.boundary, first + this.boundary.length);
      if (second < 0) break;
      const raw = this.buffer.slice(first + this.boundary.length, second);
      this.buffer = this.buffer.slice(second);
      const headerEnd = indexOf(raw, new TextEncoder().encode('\r\n\r\n'), 0);
      const headers = new TextDecoder().decode(raw.slice(0, headerEnd < 0 ? raw.length : headerEnd)).trim();
      const body = headerEnd < 0 ? new Uint8Array(0) : raw.slice(headerEnd + 4);
      const textual = /json|xml|text/i.test(headers);
      const part: Part = {
        at: Math.round((performance.now() - this.started) / 100) / 10,
        headers,
        size: body.length,
        ...(textual ? { text: new TextDecoder().decode(body) } : {}),
      };
      this.parts.push(part);
      found.push(part);
    }
    return found;
  }
}

export function indexOf(haystack: Uint8Array, needle: Uint8Array, from: number): number {
  outer: for (let i = from; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (haystack[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

export function describePart(part: Part): string {
  if (part.text === undefined) return `binary ${part.size} B`;
  const type =
    /"eventType"\s*:\s*"([^"]+)"/.exec(part.text)?.[1] ?? /<eventType>([^<]+)</.exec(part.text)?.[1] ?? '?';
  const major = /"majorEventType"\s*:\s*(\d+)/.exec(part.text)?.[1];
  const minor = /"subEventType"\s*:\s*(\d+)/.exec(part.text)?.[1];
  const serial = /"serialNo"\s*:\s*(\d+)/.exec(part.text)?.[1];
  return `${type}${major ? ` ${major}/0x${Number(minor).toString(16)}` : ''}${serial ? ` serialNo=${serial}` : ''} (${part.size} B)`;
}

export async function openEventStream(mode: string, signal: AbortSignal, rec: Recorder): Promise<Response | null> {
  const ctx = new DigestContext();
  // subscribeEvent answers with the stream itself on the same connection
  // (ISAPI "persistent connection" mode), so both modes are opened as streams.
  const { res, challenges } =
    mode === 'subscribe'
      ? await client.openStream('POST', '/ISAPI/Event/notification/subscribeEvent', ctx, signal, {
          data: SUBSCRIBE_BODY,
          contentType: 'application/xml',
        })
      : await client.openStream('GET', '/ISAPI/Event/notification/alertStream', ctx, signal);
  rec.log(`- ${mode}: HTTP ${res.status}, 401 round trips ${challenges}, content-type \`${res.headers.get('content-type')}\``);
  if (!/multipart/i.test(res.headers.get('content-type') ?? '')) {
    const text = await res.text();
    rec.save(`stream/${mode}-response`, { text, contentType: res.headers.get('content-type') ?? '' });
    rec.log(`- not a stream: ${text.slice(0, 300).replace(/\s+/g, ' ')}`);
    return null;
  }
  return res;
}

// The first try (eventMode=list with one Event, no channelMode) got 400
// MessageParametersLack; subscribeEventCap lists channelMode/eventMode all|list.
const SUBSCRIBE_BODY = `<?xml version="1.0" encoding="UTF-8"?>
<SubscribeEvent version="2.0" xmlns="http://www.isapi.org/ver20/XMLSchema">
<heartbeat>${option('heartbeat', '10')}</heartbeat>
<channelMode>all</channelMode>
<eventMode>all</eventMode>
</SubscribeEvent>`;

export async function consumeStream(
  res: Response,
  seconds: number,
  abort: AbortController,
  onPart: (part: Part) => void,
): Promise<{ parts: Part[]; ended: string }> {
  const boundary = /boundary=("?)([^";]+)\1/i.exec(res.headers.get('content-type') ?? '')?.[2] ?? 'boundary';
  const parser = new NaiveMultipart(boundary, performance.now());
  const timer = setTimeout(() => abort.abort(), seconds * 1000);
  let ended = 'timer';
  try {
    const reader = res.body!.getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) {
        ended = 'server closed the stream';
        break;
      }
      for (const part of parser.push(value)) onPart(part);
    }
  } catch (e) {
    if (!abort.signal.aborted) ended = `error: ${(e as Error).message}`;
  } finally {
    clearTimeout(timer);
  }
  return { parts: parser.parts, ended };
}
