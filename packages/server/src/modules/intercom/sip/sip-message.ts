/**
 * Разбор и сборка SIP (шаг 213). Компактные формы заголовков — RFC 3261 §7.3.3.
 * Тело сравнивается с Content-Length по байтам: не сошлось — сообщение отбрасывается.
 */

export type SipHeader = [string, string];

export interface SipMessage {
  startLine: string;
  method: string | null;
  requestUri: string | null;
  status: number | null;
  headers: SipHeader[];
  body: string;
}

export interface SipPeer {
  address: string;
  port: number;
}

const COMPACT: Record<string, string> = {
  v: 'via',
  f: 'from',
  t: 'to',
  i: 'call-id',
  m: 'contact',
  l: 'content-length',
  c: 'content-type',
};

const REASON: Record<number, string> = {
  100: 'Trying',
  180: 'Ringing',
  183: 'Session Progress',
  200: 'OK',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  408: 'Request Timeout',
  480: 'Temporarily Unavailable',
  481: 'Call/Transaction Does Not Exist',
  486: 'Busy Here',
  487: 'Request Terminated',
  488: 'Not Acceptable Here',
  500: 'Server Internal Error',
  501: 'Not Implemented',
  603: 'Decline',
};

export const SIP_SERVER = 'reflex';

export function reasonPhrase(code: number): string {
  return REASON[code] ?? 'Response';
}

export function headerValue(message: SipMessage, name: string): string | undefined {
  return message.headers.find(([header]) => header === name)?.[1];
}

export function headerValues(message: SipMessage, name: string): string[] {
  return message.headers.filter(([header]) => header === name).map(([, value]) => value);
}

/** Пользовательская часть `sip:user@host` (Request-URI, From, To, Contact). */
export function sipUser(value: string | undefined): string | null {
  return /sips?:([^@;>]+)@/.exec(value ?? '')?.[1] ?? null;
}

export function viaBranch(via: string | undefined): string {
  return /;branch=([^;\s]+)/.exec(via ?? '')?.[1] ?? '';
}

/**
 * `null` — сообщение не разобрать или Content-Length не равен телу.
 * Лишние байты после заявленной длины — тоже отказ: длина и тело расходятся.
 */
export function parseSip(raw: string): SipMessage | null {
  const splitAt = raw.indexOf('\r\n\r\n');
  if (splitAt < 0) return null;
  const head = raw.slice(0, splitAt).split('\r\n');
  const startLine = head[0] ?? '';
  const headers: SipHeader[] = [];
  for (const line of head.slice(1)) {
    if (line.length === 0) return null;
    const colon = line.indexOf(':');
    if (colon <= 0) return null;
    const name = line.slice(0, colon).trim().toLowerCase();
    headers.push([COMPACT[name] ?? name, line.slice(colon + 1).trim()]);
  }
  const statusMatch = /^SIP\/2\.0 (\d{3})(?: |$)/.exec(startLine);
  const requestMatch = /^([A-Z]+) (\S+) SIP\/2\.0$/.exec(startLine);
  if (!statusMatch && !requestMatch) return null;
  const lengths = headers.filter(([name]) => name === 'content-length').map(([, value]) => value);
  if (lengths.length !== 1 || !/^\d+$/.test(lengths[0] ?? '')) return null;
  const length = Number(lengths[0]);
  const rest = raw.slice(splitAt + 4);
  if (Buffer.byteLength(rest, 'latin1') !== length) return null;
  return {
    startLine,
    method: requestMatch?.[1] ?? null,
    requestUri: requestMatch?.[2] ?? null,
    status: statusMatch ? Number(statusMatch[1]) : null,
    headers,
    body: rest,
  };
}

/** `rport` без значения заполняется портом отправителя, рядом пишется `received` (RFC 3581). */
export function viaForResponse(via: string, peer: SipPeer): string {
  if (!/;rport(?:=|;|$)/.test(via)) return via;
  const withPort = via.replace(/;rport(?!=)/, `;rport=${peer.port}`);
  return /;received=/.test(withPort) ? withPort : `${withPort};received=${peer.address}`;
}

function toWithTag(value: string, code: number, toTag: string | null): string {
  if (code === 100 || toTag === null || /;tag=/.test(value)) return value;
  return `${value};tag=${toTag}`;
}

/** Ответ на запрос: Via в прежнем порядке, тег To с 180, тело — как передали. */
export function buildSipResponse(options: {
  request: SipMessage;
  code: number;
  toTag: string | null;
  peer: SipPeer;
  extra?: readonly SipHeader[];
  body?: string;
}): string {
  const body = options.body ?? '';
  const extra = [...(options.extra ?? [])];
  if (body.length > 0 && !extra.some(([name]) => name.toLowerCase() === 'content-type')) {
    extra.push(['Content-Type', 'application/sdp']);
  }
  const lines = [
    `SIP/2.0 ${options.code} ${reasonPhrase(options.code)}`,
    ...headerValues(options.request, 'via').map((via) => `Via: ${viaForResponse(via, options.peer)}`),
    `From: ${headerValue(options.request, 'from') ?? ''}`,
    `To: ${toWithTag(headerValue(options.request, 'to') ?? '', options.code, options.toTag)}`,
    `Call-ID: ${headerValue(options.request, 'call-id') ?? ''}`,
    `CSeq: ${headerValue(options.request, 'cseq') ?? ''}`,
    `Server: ${SIP_SERVER}`,
    ...extra.map(([name, value]) => `${name}: ${value}`),
    `Content-Length: ${Buffer.byteLength(body, 'latin1')}`,
  ];
  return `${lines.join('\r\n')}\r\n\r\n${body}`;
}

/** Исходящий запрос станции (BYE). */
export function buildSipRequest(options: {
  method: string;
  uri: string;
  via: string;
  from: string;
  to: string;
  callId: string;
  cseq: number;
  extra?: readonly SipHeader[];
  body?: string;
}): string {
  const body = options.body ?? '';
  const lines = [
    `${options.method} ${options.uri} SIP/2.0`,
    `Via: ${options.via}`,
    'Max-Forwards: 70',
    `From: ${options.from}`,
    `To: ${options.to}`,
    `Call-ID: ${options.callId}`,
    `CSeq: ${options.cseq} ${options.method}`,
    ...(options.extra ?? []).map(([name, value]) => `${name}: ${value}`),
    `Content-Length: ${Buffer.byteLength(body, 'latin1')}`,
  ];
  return `${lines.join('\r\n')}\r\n\r\n${body}`;
}
