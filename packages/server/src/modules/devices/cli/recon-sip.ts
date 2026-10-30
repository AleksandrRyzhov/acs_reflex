/**
 * SIP reconnaissance (step 173 Д13, step 210): this PC as the terminal's SIP
 * station — how to answer so the terminal talks, what refusals look like,
 * several numbers in a phone book record, «Center» with a station, registration.
 *
 *   sip-probe [--seconds N] [--samples <name>]
 *     call plan — the N-th call gets the N-th item; the person at the terminal just dials again:
 *       [--variants a,b,c,d,e,f,n,r]        answers (VARIANTS below)
 *       [--reject 480,486,404,603,408,487,503]   refusals, after the variants
 *       [--answer-after 3]                  s after INVITE to 200 OK
 *       [--hangup-after N]                  our BYE N s after 200 OK (default: the terminal hangs up)
 *     [--room 5 --phones 5005,5006]         temporary phone book record (deleted in `finally`)
 *     [--voip-first]                        VoIP first in callPriority for the whole run
 *     [--with-events]                       subscribeEvent alongside (С4: «Center» as voiceTalkEvent or INVITE)
 *     [--call-status]                       poll callStatus during a call (read only)
 *     [--dtmf 1# --dtmf-at 5 --dtmf-mode rtp|info|tone]   digits to the terminal N s after ACK (С7);
 *                                           tone — in the audio itself, no telephone-event offered
 *     [--expires 60]                        SIP/1 `expires` for the run (С8)
 *     [--outage-at N --outage-seconds M]    station silent for M s, then a fresh nonce (С8)
 *     [--register-reply 403 --register-reply-at N]   refuse REGISTER from second N (С8)
 *     [--stop-file <path>]                  ends the run as soon as the file exists
 *
 * Restored in `finally`, in this order: own phone book records → callPriority →
 * SIP/1, then read back and compared. Do not kill the process (the terminal's
 * SIP would stay pointed at this PC): --stop-file or Ctrl+C end it gracefully.
 *
 * Never logged: the SIP password, Authorization (only its parameters without
 * `response`/`nonce`), audio and video (counters, NAL types, levels only).
 */
import { createHash, randomBytes } from 'node:crypto';
import { createSocket, type RemoteInfo, type Socket } from 'node:dgram';
import { existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';

import { client, json, kind, option, recorder, sleep, status } from './recon-common';
import { DigestContext } from './recon-http';
import { beeps, linearToMulaw, maskSdp, mulawToLinear, ToneMeter } from './recon-intercom';
import { consumeStream, describePart, openEventStream } from './recon-stream';

const ISAPI_NS = 'xmlns="http://www.isapi.org/ver20/XMLSchema"';
const SIP_PORT = 5060;
const REALM = 'reflex-recon';
const ACCOUNT = '1001';

type SipMessage = {
  startLine: string;
  method: string | null;
  status: number | null;
  headers: Array<[string, string]>;
  body: string;
};

const COMPACT: Record<string, string> = { v: 'via', f: 'from', t: 'to', i: 'call-id', m: 'contact', l: 'content-length', c: 'content-type' };

function parseSip(raw: string): SipMessage | null {
  const end = raw.indexOf('\r\n\r\n');
  const head = (end < 0 ? raw : raw.slice(0, end)).split('\r\n');
  const startLine = head[0] ?? '';
  const headers: Array<[string, string]> = [];
  for (const line of head.slice(1)) {
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    headers.push([COMPACT[name] ?? name, line.slice(colon + 1).trim()]);
  }
  const statusMatch = /^SIP\/2\.0 (\d{3})/.exec(startLine);
  const methodMatch = /^([A-Z]+) \S+ SIP\/2\.0$/.exec(startLine);
  if (!statusMatch && !methodMatch) return null;
  return {
    startLine,
    method: methodMatch?.[1] ?? null,
    status: statusMatch ? Number(statusMatch[1]) : null,
    headers,
    body: end < 0 ? '' : raw.slice(end + 4),
  };
}

const header = (m: SipMessage, name: string) => m.headers.find(([n]) => n === name)?.[1];
const headersOf = (m: SipMessage, name: string) => m.headers.filter(([n]) => n === name).map(([, v]) => v);
const userOf = (uri: string | undefined) => /sips?:([^@;>]+)@/.exec(uri ?? '')?.[1] ?? '?';
const tag = () => randomBytes(6).toString('hex');

/** Headers of the terminal's requests worth seeing (no secrets in them). */
const NOTABLE = ['user-agent', 'allow', 'supported', 'require', 'session-expires', 'min-se', 'reason', 'content-type', 'expires'];
const notable = (m: SipMessage) =>
  NOTABLE.map((n) => [n, header(m, n)] as const)
    .filter(([, v]) => v !== undefined)
    .map(([n, v]) => `${n}: \`${v}\``)
    .join(', ');

/** Authorization without `response` (with a weak password the hash allows guessing). */
function describeAuthorization(value: string | undefined): string {
  if (!value) return 'none';
  return value.replace(/response="[^"]*"/, 'response=…').replace(/nonce="[^"]*"/, 'nonce=…').replace(/cnonce="[^"]*"/, 'cnonce=…');
}

function verifyDigest(value: string, method: string, password: string, nonce: string): boolean {
  const p = new Map<string, string>();
  for (const m of value.replace(/^Digest\s+/i, '').matchAll(/([a-zA-Z]+)=(?:"([^"]*)"|([^\s,]+))/g)) p.set(m[1]!.toLowerCase(), m[2] ?? m[3] ?? '');
  const md5 = (s: string) => createHash('md5').update(s).digest('hex');
  const ha1 = md5(`${p.get('username')}:${p.get('realm')}:${password}`);
  const ha2 = md5(`${method}:${p.get('uri')}`);
  const expected = p.get('qop')
    ? md5(`${ha1}:${nonce}:${p.get('nc')}:${p.get('cnonce')}:${p.get('qop')}:${ha2}`)
    : md5(`${ha1}:${nonce}:${ha2}`);
  return p.get('nonce') === nonce && expected === p.get('response');
}

function localAddressFor(host: string): string {
  const prefix = host.split('.').slice(0, 3).join('.');
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && a.address.startsWith(`${prefix}.`)) return a.address;
  }
  throw new Error(`no local IPv4 in ${prefix}.0/24`);
}

// ---------------------------------------------------------------- G.711 A-law (variant d)

/** ITU-T G.711 A-law encoder (13-bit magnitude, segment search). */
export function linearToAlaw(sample: number): number {
  let pcm = Math.max(-32768, Math.min(32767, Math.round(sample))) >> 3;
  let mask = 0xd5;
  if (pcm < 0) {
    mask = 0x55;
    pcm = -pcm - 1;
  }
  const ends = [0x1f, 0x3f, 0x7f, 0xff, 0x1ff, 0x3ff, 0x7ff, 0xfff];
  const seg = ends.findIndex((e) => pcm <= e);
  if (seg < 0) return 0x7f ^ mask;
  const mantissa = seg < 2 ? (pcm >> 1) & 0x0f : (pcm >> seg) & 0x0f;
  return ((seg << 4) | mantissa) ^ mask;
}

export function alawToLinear(byte: number): number {
  const a = byte ^ 0x55;
  const seg = (a & 0x70) >> 4;
  let t = (a & 0x0f) << 4;
  t += seg === 0 ? 8 : 0x108;
  if (seg > 1) t <<= seg - 1;
  return a & 0x80 ? t : -t;
}

// ---------------------------------------------------------------- in-band DTMF (--dtmf-mode tone)

const DTMF_KEYS = ['123A', '456B', '789C', '*0#D'];
const DTMF_ROWS = [697, 770, 852, 941];
const DTMF_COLS = [1209, 1336, 1477, 1633];

/** Two tones per digit at −10 dBFS each, 200 ms, then 100 ms silence; 8 kHz linear samples. */
export function dtmfTones(digits: string): Float64Array {
  const out: number[] = [];
  for (const digit of digits.toUpperCase()) {
    const row = DTMF_KEYS.findIndex((r) => r.includes(digit));
    if (row < 0) continue;
    const low = DTMF_ROWS[row]!;
    const high = DTMF_COLS[DTMF_KEYS[row]!.indexOf(digit)]!;
    for (let n = 0; n < 1600; n++) out.push(10362 * (Math.sin((2 * Math.PI * low * n) / 8000) + Math.sin((2 * Math.PI * high * n) / 8000)));
    for (let n = 0; n < 800; n++) out.push(0);
  }
  return Float64Array.from(out);
}

// ---------------------------------------------------------------- RTP

function rtpParts(buf: Buffer): { pt: number; payload: Buffer } | null {
  if (buf.length < 12 || buf[0]! >> 6 !== 2) return null;
  let offset = 12 + (buf[0]! & 0x0f) * 4;
  if (buf[0]! & 0x10) {
    if (buf.length < offset + 4) return null;
    offset += 4 + buf.readUInt16BE(offset + 2) * 4;
  }
  const end = buf[0]! & 0x20 ? buf.length - buf[buf.length - 1]! : buf.length;
  if (offset > end) return null;
  return { pt: buf[1]! & 0x7f, payload: buf.subarray(offset, end) };
}

function rtpPacket(pt: number, marker: boolean, seq: number, ts: number, ssrc: number, payload: Uint8Array): Buffer {
  const packet = Buffer.alloc(12 + payload.length);
  packet[0] = 0x80;
  packet[1] = (marker ? 0x80 : 0) | pt;
  packet.writeUInt16BE(seq & 0xffff, 2);
  packet.writeUInt32BE(ts >>> 0, 4);
  packet.writeUInt32BE(ssrc, 8);
  packet.set(payload, 12);
  return packet;
}

const DTMF_EVENTS = '0123456789*#ABCD';

/** Terminal audio of one call: counters, payload types, levels — nothing kept. */
class AudioIn {
  packets = 0;
  firstAt = -1;
  readonly pts = new Map<number, number>();
  readonly sizes = new Map<number, number>();
  readonly odd: string[] = [];
  readonly digits: string[] = [];
  readonly meter = new ToneMeter();

  push(buf: Buffer, at: number, eventPt: number | null): void {
    this.packets += 1;
    if (this.firstAt < 0) this.firstAt = at;
    const rtp = rtpParts(buf);
    if (!rtp) {
      // Not RTP (2026-10-29: one 4-byte packet) — the first bytes only, it is not sound.
      if (this.odd.length < 5) this.odd.push(`${buf.length} B \`${buf.subarray(0, 8).toString('hex')}\``);
      return;
    }
    this.pts.set(rtp.pt, (this.pts.get(rtp.pt) ?? 0) + 1);
    this.sizes.set(rtp.payload.length, (this.sizes.get(rtp.payload.length) ?? 0) + 1);
    if (rtp.pt === 0) this.meter.push(rtp.payload);
    else if (rtp.pt === 8) this.meter.push(Uint8Array.from(rtp.payload, (b) => linearToMulaw(alawToLinear(b))));
    else if (rtp.pt === eventPt && rtp.payload.length >= 4 && rtp.payload[1]! & 0x80) {
      const digit = DTMF_EVENTS[rtp.payload[0]!] ?? `#${rtp.payload[0]}`;
      if (this.digits.at(-1) !== digit) this.digits.push(digit);
    }
  }

  summary(since: number): string {
    if (this.packets === 0) return 'none';
    const map = (m: Map<number, number>) => [...m].map(([k, n]) => `${k}×${n}`).join(', ') || '-';
    return `${this.packets} packets, first ${since >= 0 ? `+${round(this.firstAt - since)} s after 200 OK` : `at ${this.firstAt} s`}; PT ${map(this.pts)}; payload sizes ${map(this.sizes)}${this.odd.length ? `; not RTP: ${this.odd.join(', ')}` : ''}${this.digits.length ? `; DTMF events ${this.digits.join('')}` : ''}; ${this.meter.summary()}`;
  }
}

/** Terminal video of one call (С10): NAL types, codec from SPS, IDR timing — nothing kept. */
class VideoIn {
  packets = 0;
  bytes = 0;
  empty = 0;
  firstAt = -1;
  codec = '';
  readonly nal = new Map<number, number>();
  readonly idrAt: number[] = [];

  push(buf: Buffer, at: number): void {
    this.packets += 1;
    this.bytes += buf.length;
    if (this.firstAt < 0) this.firstAt = at;
    const p = rtpParts(buf)?.payload;
    if (!p || p.length === 0) {
      this.empty += 1;
      return;
    }
    const type = p[0]! & 0x1f;
    if (type === 28) {
      if (p.length > 1 && p[1]! & 0x80) this.unit(p[1]! & 0x1f, null, at);
    } else if (type === 24) {
      for (let i = 1; i + 2 < p.length; ) {
        const size = p.readUInt16BE(i);
        this.unit(p[i + 2]! & 0x1f, p.subarray(i + 2, i + 2 + size), at);
        i += 2 + size;
      }
    } else {
      this.unit(type, p, at);
    }
  }

  private unit(type: number, bytes: Uint8Array | null, at: number): void {
    this.nal.set(type, (this.nal.get(type) ?? 0) + 1);
    if (type === 5) this.idrAt.push(at);
    if (type === 7 && bytes && bytes.length >= 4 && !this.codec) {
      this.codec = `avc1.${Buffer.from(bytes.subarray(1, 4)).toString('hex')}`;
    }
  }

  summary(since: number): string {
    if (this.packets === 0) return 'none';
    const gaps = this.idrAt.slice(1).map((t, i) => t - this.idrAt[i]!).sort((a, b) => a - b);
    const rel = (t: number) => (since >= 0 ? `+${round(t - since)} s after 200 OK` : `at ${t} s`);
    return `${this.packets} packets (${this.empty} empty), ${this.bytes} B, first ${rel(this.firstAt)}; NAL starts ${[...this.nal].map(([t, n]) => `${t}×${n}`).join(', ')}; SPS codec ${this.codec || '-'}; first IDR ${this.idrAt.length ? rel(this.idrAt[0]!) : '-'}, IDR interval median ${gaps.length ? `${round(gaps[gaps.length >> 1]!)} s` : '-'}`;
  }
}

const round = (n: number) => Math.round(n * 10) / 10;

// ---------------------------------------------------------------- variants

const VARIANTS = {
  a: '180, 200 OK after --answer-after (PCMU, video recvonly) — as on 2026-10-29',
  b: 'a + Allow, Supported, User-Agent, Contact ;transport=udp, a=ptime:20, telephone-event',
  c: '183 Session Progress with SDP and our RTP at once, then 200 OK',
  d: 'a with PCMA (the second supported codec of the offer; the first one, PCMU, is a)',
  e: '200 OK at once, no 180',
  f: 'a with VoIP first in callPriority for this call',
  n: '180, no answer (until CANCEL)',
  r: '180, then 480 after --answer-after (ringing, then refused)',
  '480': '480 Temporarily Unavailable at once',
  '486': '486 Busy Here at once',
  '404': '404 Not Found at once',
  '603': '603 Decline at once',
  '408': '408 Request Timeout at once',
  '487': '487 Request Terminated at once',
  '503': '503 Service Unavailable at once',
} as const;
type Variant = keyof typeof VARIANTS;

const REASONS: Record<string, string> = { '480': 'Temporarily Unavailable', '486': 'Busy Here', '404': 'Not Found', '603': 'Decline', '408': 'Request Timeout', '487': 'Request Terminated', '503': 'Service Unavailable' };

/** Answer SDP: same m-lines in the same order; audio on our port, video received, the rest declined (port 0). */
function answerSdp(offer: string, ip: string, audioPort: number, videoPort: number, codec: 0 | 8, extras: { ptime: boolean; eventPt: number | null }): string {
  const lines = ['v=0', `o=reflex 1 1 IN IP4 ${ip}`, 's=reflex', `c=IN IP4 ${ip}`, 't=0 0'];
  for (const section of offer.split(/\r?\nm=/).slice(1)) {
    const [kindName, , proto, ...fmts] = section.split(/\r?\n/)[0]!.split(' ');
    const h264 = /a=rtpmap:(\d+) H264\/90000/.exec(section)?.[1];
    if (kindName === 'audio' && fmts.includes(String(codec))) {
      const pts = [codec, ...(extras.eventPt === null ? [] : [extras.eventPt])];
      lines.push(`m=audio ${audioPort} ${proto} ${pts.join(' ')}`, `a=rtpmap:${codec} ${codec === 0 ? 'PCMU' : 'PCMA'}/8000`);
      if (extras.eventPt !== null) lines.push(`a=rtpmap:${extras.eventPt} telephone-event/8000`, `a=fmtp:${extras.eventPt} 0-15`);
      if (extras.ptime) lines.push('a=ptime:20');
      lines.push('a=sendrecv');
    } else if (kindName === 'video' && h264) {
      // The terminal offers its camera `sendonly` — we only receive.
      lines.push(`m=video ${videoPort} ${proto} ${h264}`, `a=rtpmap:${h264} H264/90000`, `a=fmtp:${h264} packetization-mode=1`, 'a=recvonly');
    } else {
      lines.push(`m=${kindName} 0 ${proto} ${fmts[0] ?? '0'}`);
    }
  }
  return `${lines.join('\r\n')}\r\n`;
}

/** Our RTP stream; `inband` — samples of a pending DTMF tone, sent instead of silence. */
type Media = { seq: number; ts: number; ssrc: number; paused: boolean; inband: Uint8Array | null };

type Leg = {
  callId: string;
  invite: SipMessage;
  from: RemoteInfo;
  toTag: string;
  number: string;
  invitedAt: number;
  answered: boolean;
  acked: boolean;
  ended: boolean;
  endedBy: string;
  lastResponse: string;
  retransmit?: ReturnType<typeof setTimeout>;
  remoteRtp?: { ip: string; port: number };
  codec: 0 | 8;
  eventPt: number | null;
  localCseq: number;
  media?: Media;
};

type Attempt = {
  n: number;
  variant: Variant;
  legs: Leg[];
  answeredAt: number;
  closing?: ReturnType<typeof setTimeout>;
  closed: boolean;
  timeline: string[];
  audio: AudioIn;
  video: VideoIn;
};

export async function commandSipProbe(): Promise<void> {
  const rec = await recorder();
  const plan = [...option('variants', '').split(','), ...option('reject', '').split(',')]
    .map((s) => s.trim())
    .filter(Boolean) as Variant[];
  for (const v of plan) if (!(v in VARIANTS)) throw new Error(`unknown variant ${v}; known: ${Object.keys(VARIANTS).join(', ')}`);
  const seconds = Number(option('seconds', plan.length > 0 ? '1800' : '240'));
  const answerAfter = Number(option('answer-after', '3'));
  const hangupAfter = Number(option('hangup-after', '-1'));
  const samples = option('samples', 'probe');
  const stopFile = option('stop-file', '');
  const dtmf = option('dtmf', '');
  const dtmfAt = Number(option('dtmf-at', '5'));
  const dtmfMode = option('dtmf-mode', 'rtp');
  const expires = option('expires', '60');
  const outageAt = Number(option('outage-at', '-1'));
  const outageSeconds = Number(option('outage-seconds', '60'));
  const registerReply = Number(option('register-reply', '0'));
  const registerReplyAt = Number(option('register-reply-at', '0'));
  const voipFirst = process.argv.includes('--voip-first');
  const withEvents = process.argv.includes('--with-events');
  const callStatusPoll = process.argv.includes('--call-status');
  const ip = localAddressFor(client.target.host);
  const password = randomBytes(9).toString('base64url').slice(0, 12);

  rec.log(`# sip-probe ${samples} (window ${seconds} s; registrar <recon-pc>:${SIP_PORT}/udp; expires ${expires})`);
  rec.log('');
  rec.log(`- plan: ${plan.length ? plan.map((v, i) => `${i + 1}. \`${v}\` — ${VARIANTS[v]}`).join('; ') : 'none — every call rings unanswered (`n`)'}`);
  rec.log(`- answer ${answerAfter} s after INVITE${hangupAfter >= 0 ? `, our BYE ${hangupAfter} s after 200 OK` : ', the terminal hangs up'}${voipFirst ? '; VoIP first for the whole run' : ''}${withEvents ? '; subscribeEvent open' : ''}${dtmf ? `; DTMF \`${dtmf}\` by ${dtmfMode} ${dtmfAt} s after ACK` : ''}`);
  if (outageAt >= 0) rec.log(`- station outage at ${outageAt} s for ${outageSeconds} s`);
  if (registerReply) rec.log(`- REGISTER answered ${registerReply} from ${registerReplyAt} s`);

  const started = performance.now();
  const at = () => round((performance.now() - started) / 1000);
  const hide = (line: string) => line.replaceAll(ip, '<recon-pc>').replaceAll(client.target.host, '<device>');
  const station: string[] = [];
  const attempts: Attempt[] = [];
  const mark = (attempt: Attempt | null, line: string) => {
    (attempt?.timeline ?? station).push(`| ${at()} | ${hide(line)} |`);
    console.log(`  +${at()}s ${attempt ? `[#${attempt.n} ${attempt.variant}] ` : ''}${hide(line)}`);
  };

  // Media sockets: one audio and one video port for the whole run; packets belong to the current call.
  const rtp = createSocket('udp4');
  const video = createSocket('udp4');
  await new Promise<void>((ok) => rtp.bind(0, '0.0.0.0', ok));
  await new Promise<void>((ok) => video.bind(0, '0.0.0.0', ok));
  const rtpPort = rtp.address().port;
  const videoPort = video.address().port;
  let current: Attempt | null = null;
  rtp.on('message', (buf) => {
    if (!current) return;
    if (current.audio.packets === 0) mark(current, `audio RTP: first packet from the terminal (${buf.length} B)`);
    current.audio.push(buf, at(), current.legs[0]?.eventPt ?? null);
  });
  video.on('message', (buf) => {
    if (!current) return;
    if (current.video.packets === 0) mark(current, 'video RTP: first packet');
    current.video.push(buf, at());
  });

  // ---- SIP transport (closed and reopened by --outage-at)
  let sip: Socket | null = null;
  let nonce = randomBytes(12).toString('hex');
  const send = (text: string, to: { address: string; port: number }) => sip?.send(Buffer.from(text), to.port, to.address);
  const legs = new Map<string, Leg>();
  const dtmfLegs = new Set<Leg>();

  const response = (req: SipMessage, to: RemoteInfo, code: number, reason: string, extra: string[] = [], body = ''): string => {
    const toHeader = header(req, 'to') ?? '';
    const callId = header(req, 'call-id') ?? '';
    const toTag = legs.get(callId)?.toTag ?? tag();
    return [
      `SIP/2.0 ${code} ${reason}`,
      ...headersOf(req, 'via').map((v) => `Via: ${v.includes('rport') ? v.replace(/;rport(?!=)/, `;rport=${to.port}`).concat(v.includes('received') ? '' : `;received=${to.address}`) : v}`),
      `From: ${header(req, 'from') ?? ''}`,
      `To: ${code === 100 || /;tag=/.test(toHeader) ? toHeader : `${toHeader};tag=${toTag}`}`,
      `Call-ID: ${callId}`,
      `CSeq: ${header(req, 'cseq') ?? ''}`,
      'Server: reflex-recon',
      ...extra,
      ...(body ? ['Content-Type: application/sdp'] : []),
      `Content-Length: ${Buffer.byteLength(body)}`,
      '',
      body,
    ].join('\r\n');
  };
  const respond = (req: SipMessage, to: RemoteInfo, code: number, reason: string, extra: string[] = [], body = '') => {
    const text = response(req, to, code, reason, extra, body);
    send(text, to);
    return text;
  };

  /** A final response to INVITE over UDP is repeated until ACK (RFC 3261, 17.2.1): T1 doubling up to 4 s, 32 s at most. */
  const respondUntilAck = (leg: Leg, attempt: Attempt, text: string) => {
    leg.acked = false;
    leg.lastResponse = text;
    clearTimeout(leg.retransmit);
    send(text, leg.from);
    const startedAt = performance.now();
    let interval = 500;
    const tick = () => {
      if (leg.acked) return;
      if (performance.now() - startedAt > 32_000) {
        mark(attempt, `no ACK for \`${text.split('\r\n')[0]}\` in 32 s`);
        if (!leg.answered) legEnded(leg, attempt, 'no ACK to the final response');
        return;
      }
      send(text, leg.from);
      interval = Math.min(interval * 2, 4000);
      leg.retransmit = setTimeout(tick, interval);
    };
    leg.retransmit = setTimeout(tick, interval);
  };

  const contactFor = (leg: Leg, variant: Variant) =>
    `Contact: <sip:${leg.number}@${ip}:${SIP_PORT}${variant === 'b' ? ';transport=udp' : ''}>`;
  const variantHeaders = (variant: Variant) =>
    variant === 'b' ? ['Allow: INVITE, ACK, CANCEL, BYE, OPTIONS, INFO, UPDATE', 'Supported: replaces', 'User-Agent: reflex-recon'] : [];

  const inDialog = (leg: Leg, method: string, extra: string[] = [], body = '') => {
    const contact = /<([^>]+)>/.exec(header(leg.invite, 'contact') ?? '')?.[1] ?? `sip:${leg.from.address}`;
    leg.localCseq += 1;
    send(
      [
        `${method} ${contact} SIP/2.0`,
        `Via: SIP/2.0/UDP ${ip}:${SIP_PORT};branch=z9hG4bK${tag()};rport`,
        'Max-Forwards: 70',
        `From: ${header(leg.invite, 'to')};tag=${leg.toTag}`,
        `To: ${header(leg.invite, 'from')}`,
        `Call-ID: ${leg.callId}`,
        `CSeq: ${leg.localCseq} ${method}`,
        `Contact: <sip:${leg.number}@${ip}:${SIP_PORT}>`,
        ...extra,
        `Content-Length: ${Buffer.byteLength(body)}`,
        '',
        body,
      ].join('\r\n'),
      leg.from,
    );
  };

  // ---- our media: 4 beeps, then silence until the call ends (a talk without our RTP may time out)
  const startMedia = (leg: Leg, attempt: Attempt) => {
    if (leg.media || !leg.remoteRtp) return;
    const media: Media = { seq: 0, ts: 0, ssrc: randomBytes(4).readUInt32BE(), paused: false, inband: null };
    leg.media = media;
    const tone = leg.codec === 0 ? beeps(4) : Uint8Array.from(beeps(4), (b) => linearToAlaw(mulawToLinear(b)));
    const silence = leg.codec === 0 ? 0xff : 0xd5;
    const target = leg.remoteRtp;
    void (async () => {
      const t0 = performance.now();
      for (let slot = 0; !leg.ended; slot++) {
        const offset = slot * 160;
        if (offset === tone.length) mark(attempt, `RTP: 4 beeps sent (${leg.codec === 0 ? 'PCMU' : 'PCMA'}, 20 ms packets), silence follows`);
        if (!media.paused) {
          const chunk = new Uint8Array(160).fill(silence);
          if (offset < tone.length) chunk.set(tone.subarray(offset, offset + 160));
          else if (media.inband) {
            chunk.set(media.inband.subarray(0, 160));
            media.inband = media.inband.length > 160 ? media.inband.subarray(160) : null;
          }
          rtp.send(rtpPacket(leg.codec, media.seq === 0, media.seq, media.ts, media.ssrc, chunk), target.port, target.ip);
          media.seq += 1;
        }
        media.ts += 160;
        const wait = t0 + (slot + 1) * 20 - performance.now();
        if (wait > 0) await sleep(wait);
      }
    })();
  };

  /** RFC 4733 events: 200 ms per digit (10 packets), 3 end packets, 100 ms pause; our audio pauses meanwhile. */
  const sendDtmf = async (leg: Leg, attempt: Attempt) => {
    if (dtmfMode === 'info') {
      for (const digit of dtmf) {
        inDialog(leg, 'INFO', ['Content-Type: application/dtmf-relay'], `Signal=${digit}\r\nDuration=250\r\n`);
        mark(attempt, `→ INFO dtmf-relay Signal=${digit}`);
        await sleep(400);
      }
      return;
    }
    if (dtmfMode === 'tone') {
      // Тон в самом звуке, без telephone-event: как «#» с телефона у микрофона оператора.
      if (!leg.media) return mark(attempt, 'DTMF tone skipped: no media');
      const linear = dtmfTones(dtmf);
      leg.media.inband = leg.codec === 0 ? Uint8Array.from(linear, linearToMulaw) : Uint8Array.from(linear, linearToAlaw);
      mark(attempt, `RTP: in-band DTMF tone «${dtmf}» sent (${leg.codec === 0 ? 'PCMU' : 'PCMA'}, 200 ms per digit)`);
      return;
    }
    const media = leg.media;
    if (!media || leg.eventPt === null || !leg.remoteRtp) {
      mark(attempt, 'DTMF by RTP skipped: no telephone-event in the offer or no media');
      return;
    }
    media.paused = true;
    for (const digit of dtmf) {
      const event = DTMF_EVENTS.indexOf(digit.toUpperCase());
      if (event < 0) continue;
      const ts = media.ts;
      for (let k = 1; k <= 13; k++) {
        const end = k > 10;
        const payload = Uint8Array.of(event, (end ? 0x80 : 0) | 10, ((Math.min(k, 10) * 160) >> 8) & 0xff, (Math.min(k, 10) * 160) & 0xff);
        rtp.send(rtpPacket(leg.eventPt, k === 1, media.seq, ts, media.ssrc, payload), leg.remoteRtp.port, leg.remoteRtp.ip);
        media.seq += 1;
        if (k < 10) await sleep(20);
      }
      mark(attempt, `RTP: telephone-event «${digit}» sent (PT ${leg.eventPt}, 200 ms)`);
      await sleep(100);
    }
    media.paused = false;
  };

  // ---- callPriority: VoIP first for the run (--voip-first) or for a `f` call
  let originalPriority: string | null = null;
  let priorityChanged = false;
  const setVoipFirst = async (attempt: Attempt | null) => {
    if (priorityChanged) return;
    originalPriority ??= (await client.request('GET', '/ISAPI/VideoIntercom/callPriority?format=json')).text;
    const body = JSON.parse(originalPriority) as { CallPriority: { Priorities: Array<{ targets: { unitType: string[] }; priority: number; timeout: number }> } };
    const reordered = body.CallPriority.Priorities.map((p) => ({
      ...p,
      targets: { unitType: p.priority === 0 ? ['VoIP'] : p.priority === 1 ? ['platform', 'indoor'] : p.targets.unitType },
    }));
    const r = await client.request('PUT', '/ISAPI/VideoIntercom/callPriority?format=json', {
      contentType: 'application/json',
      body: json({ CallPriority: { Priorities: reordered } }),
    });
    priorityChanged = true;
    mark(attempt, `callPriority VoIP first: ${kind(r)} ${status(r)}`);
  };
  const restorePriority = async (attempt: Attempt | null) => {
    if (!priorityChanged || originalPriority === null) return;
    const r = await client.request('PUT', '/ISAPI/VideoIntercom/callPriority?format=json', { contentType: 'application/json', body: originalPriority });
    priorityChanged = false;
    mark(attempt, `callPriority restored: ${kind(r)} ${status(r)}`);
  };

  // ---- calls
  let planIndex = 0;
  let doneAt = -1;
  const lastPlanned = Math.max(plan.length, 1);
  const announceNext = () => {
    const next = plan[planIndex];
    console.log(next ? `>>> next call (#${planIndex + 1}): variant ${next} — ${VARIANTS[next]}; dial the number on the terminal` : '>>> plan done');
  };

  const closeAttempt = (attempt: Attempt) => {
    attempt.closed = true;
    if (current === attempt) current = null;
    mark(attempt, `call over: ${attempt.legs.map((l) => `${l.number} — ${l.endedBy}`).join('; ')}`);
    void (async () => {
      if (attempt.variant === 'f' && !voipFirst) await restorePriority(attempt);
      if (plan[planIndex] === 'f') await setVoipFirst(null);
      if (attempt.n >= lastPlanned && doneAt < 0) doneAt = at();
      announceNext();
    })();
  };
  /** A call is over when all its legs are; 5 s of grace catch numbers the terminal calls one after another (С3). */
  const legEnded = (leg: Leg, attempt: Attempt, by: string) => {
    if (leg.ended) return;
    leg.ended = true;
    leg.endedBy = `${by} +${round(at() - leg.invitedAt)} s after INVITE`;
    clearTimeout(leg.retransmit);
    if (attempt.legs.every((l) => l.ended)) attempt.closing = setTimeout(() => closeAttempt(attempt), 5000);
  };
  const attemptOf = (leg: Leg) => attempts.find((a) => a.legs.includes(leg))!;

  const answer = (leg: Leg, attempt: Attempt) => {
    if (leg.ended || leg.answered) return;
    leg.answered = true;
    attempt.answeredAt = at();
    const sdp = answerSdp(leg.invite.body, ip, rtpPort, videoPort, leg.codec, {
      ptime: attempt.variant === 'b',
      eventPt: attempt.variant === 'b' || (dtmf && dtmfMode === 'rtp') ? leg.eventPt : null,
    });
    rec.save(`intercom/sip/${samples}/answer-sdp-${attempt.n}-${attempt.variant}`, { text: maskSdp(sdp, client.target.host), contentType: 'text/plain' });
    respondUntilAck(leg, attempt, response(leg.invite, leg.from, 200, 'OK', [contactFor(leg, attempt.variant), ...variantHeaders(attempt.variant)], sdp));
    mark(attempt, `→ 200 OK (${leg.codec === 0 ? 'PCMU' : 'PCMA'}${leg.eventPt !== null && sdp.includes('telephone-event') ? ' + telephone-event' : ''}, video recvonly)`);
    if (hangupAfter >= 0) {
      setTimeout(() => {
        if (leg.ended) return;
        inDialog(leg, 'BYE');
        mark(attempt, '→ BYE');
        legEnded(leg, attempt, 'our BYE');
      }, hangupAfter * 1000);
    }
  };

  const onInvite = (m: SipMessage, from: RemoteInfo) => {
    const callId = header(m, 'call-id') ?? '';
    const known = legs.get(callId);
    if (known) {
      const attempt = attemptOf(known);
      if (/;tag=/.test(header(m, 'to') ?? '')) {
        // re-INVITE in the dialog (2026-10-29 such a request would have been dropped as a retransmission)
        mark(attempt, `← re-INVITE (${header(m, 'cseq')}) SDP: ${sdpSummary(m.body)}${notable(m) ? `; ${notable(m)}` : ''} → 200 with the same answer`);
        rec.save(`intercom/sip/${samples}/reinvite-sdp-${attempt.n}`, { text: maskSdp(m.body, client.target.host), contentType: 'text/plain' });
        const sdp = answerSdp(m.body || known.invite.body, ip, rtpPort, videoPort, known.codec, { ptime: attempt.variant === 'b', eventPt: attempt.variant === 'b' ? known.eventPt : null });
        respondUntilAck(known, attempt, response(m, from, 200, 'OK', [contactFor(known, attempt.variant), ...variantHeaders(attempt.variant)], sdp));
      } else if (known.lastResponse) {
        send(known.lastResponse, from); // INVITE retransmission: repeat the last response
      }
      return;
    }
    const number = userOf(m.startLine.split(' ')[1]);
    const offer = m.body;
    const audio = /m=audio (\d+)/.exec(offer);
    const cAddr = /c=IN IP4 (\S+)/.exec(offer)?.[1];
    const eventPt = /a=rtpmap:(\d+) telephone-event\/8000/.exec(offer)?.[1];
    let attempt = current;
    const joined = attempt !== null;
    if (!attempt) {
      const variant: Variant = plan[planIndex] ?? 'n';
      planIndex += 1;
      attempt = { n: attempts.length + 1, variant, legs: [], answeredAt: -1, closed: false, timeline: [], audio: new AudioIn(), video: new VideoIn() };
      attempts.push(attempt);
      current = attempt;
    }
    clearTimeout(attempt.closing);
    const leg: Leg = {
      callId,
      invite: m,
      from,
      toTag: tag(),
      number,
      invitedAt: at(),
      answered: false,
      acked: false,
      ended: false,
      endedBy: 'still ringing at the end',
      lastResponse: '',
      remoteRtp: audio && cAddr ? { ip: cAddr, port: Number(audio[1]) } : undefined,
      codec: attempt.variant === 'd' ? 8 : 0,
      eventPt: eventPt === undefined ? null : Number(eventPt),
      localCseq: 0,
    };
    legs.set(callId, leg);
    attempt.legs.push(leg);
    const first = attempt.legs[0]!;
    mark(attempt, `← INVITE «${number}»${joined ? ` (another leg, +${round(leg.invitedAt - first.invitedAt)} s after the first)` : ''}, From \`${header(m, 'from')}\`, auth ${describeAuthorization(header(m, 'authorization'))}; ${notable(m)}`);
    if (!joined) {
      rec.save(`intercom/sip/${samples}/invite-sdp-${attempt.n}`, { text: maskSdp(offer, client.target.host), contentType: 'text/plain' });
      mark(attempt, `INVITE SDP: ${sdpSummary(offer)}`);
    }
    leg.lastResponse = respond(m, from, 100, 'Trying');
    const v = attempt.variant;
    // Further legs of a call only ring: what does the terminal do with them when the first one answers (С3)?
    if (joined) {
      leg.lastResponse = respond(m, from, 180, 'Ringing', [contactFor(leg, v)]);
      mark(attempt, `→ 100, 180 to «${number}»`);
      return;
    }
    if (v in REASONS) {
      respondUntilAck(leg, attempt, response(m, from, Number(v), REASONS[v]!));
      mark(attempt, `→ 100, ${v} ${REASONS[v]}`);
      return;
    }
    if (v === 'e') {
      mark(attempt, '→ 100');
      answer(leg, attempt);
      return;
    }
    if (v === 'c') {
      const sdp = answerSdp(offer, ip, rtpPort, videoPort, leg.codec, { ptime: false, eventPt: null });
      leg.lastResponse = respond(m, from, 183, 'Session Progress', [contactFor(leg, v)], sdp);
      mark(attempt, '→ 100, 183 Session Progress with SDP; our RTP starts');
      startMedia(leg, attempt);
    } else {
      leg.lastResponse = respond(m, from, 180, 'Ringing', [contactFor(leg, v), ...variantHeaders(v)]);
      mark(attempt, '→ 100, 180 Ringing');
    }
    if (v === 'r')
      setTimeout(() => {
        if (leg.ended) return;
        respondUntilAck(leg, attempt, response(m, from, 480, REASONS['480']!));
        mark(attempt, '→ 480 Temporarily Unavailable after ringing');
      }, answerAfter * 1000);
    else if (v !== 'n') setTimeout(() => answer(leg, attempt), answerAfter * 1000);
  };

  const onSip = (buf: Buffer, from: RemoteInfo) => {
    const m = parseSip(buf.toString('utf8'));
    if (!m) return;
    const callId = header(m, 'call-id') ?? '';
    const leg = legs.get(callId);
    const attempt = leg ? attemptOf(leg) : null;
    if (m.status !== null) {
      mark(attempt, `← ${m.startLine} (${header(m, 'cseq')})`);
      return;
    }
    switch (m.method) {
      case 'REGISTER': {
        const auth = header(m, 'authorization');
        if (!auth) {
          mark(null, `← REGISTER ${userOf(header(m, 'to'))}, Expires ${header(m, 'expires') ?? '-'}, Contact \`${header(m, 'contact') ?? '-'}\`, User-Agent \`${header(m, 'user-agent') ?? '-'}\` → 401`);
          respond(m, from, 401, 'Unauthorized', [`WWW-Authenticate: Digest realm="${REALM}", nonce="${nonce}", algorithm=MD5, qop="auth"`]);
          return;
        }
        const ok = verifyDigest(auth, 'REGISTER', password, nonce);
        const refuse = registerReply && at() >= registerReplyAt ? registerReply : 0;
        const code = !ok ? 403 : refuse || 200;
        mark(null, `← REGISTER with ${describeAuthorization(auth)}, Expires ${header(m, 'expires') ?? '-'} → ${code}`);
        if (code === 200) {
          respond(m, from, 200, 'OK', [`Contact: ${header(m, 'contact') ?? ''};expires=${header(m, 'expires') ?? '60'}`, `Expires: ${header(m, 'expires') ?? '60'}`]);
        } else {
          respond(m, from, code, { 403: 'Forbidden', 404: 'Not Found', 503: 'Service Unavailable' }[code] ?? 'Refused');
        }
        return;
      }
      case 'INVITE':
        onInvite(m, from);
        return;
      case 'ACK': {
        if (!leg || !attempt) return;
        const first = !leg.acked;
        leg.acked = true;
        clearTimeout(leg.retransmit);
        if (!first) return;
        mark(attempt, '← ACK');
        if (leg.answered) {
          startMedia(leg, attempt);
          // Once per leg: a re-INVITE brings another ACK.
          if (dtmf && !dtmfLegs.has(leg)) {
            dtmfLegs.add(leg);
            setTimeout(() => void sendDtmf(leg, attempt), dtmfAt * 1000);
          }
        } else {
          legEnded(leg, attempt, `refused ${leg.lastResponse.split(' ')[1]}`);
        }
        return;
      }
      case 'CANCEL': {
        respond(m, from, 200, 'OK');
        if (!leg || !attempt) return;
        mark(attempt, `← CANCEL «${leg.number}»${notable(m) ? ` (${notable(m)})` : ''} → 200, 487`);
        if (!leg.answered) respondUntilAck(leg, attempt, response(leg.invite, leg.from, 487, 'Request Terminated'));
        legEnded(leg, attempt, 'CANCEL');
        return;
      }
      case 'BYE': {
        respond(m, from, 200, 'OK');
        if (!leg || !attempt) return;
        mark(attempt, `← BYE${notable(m) ? ` (${notable(m)})` : ''} → 200`);
        legEnded(leg, attempt, 'terminal BYE');
        return;
      }
      default: {
        const extra = m.method === 'OPTIONS' ? ['Allow: INVITE, ACK, CANCEL, BYE, OPTIONS, INFO'] : [];
        respond(m, from, 200, 'OK', extra);
        const body = /dtmf-relay/i.test(header(m, 'content-type') ?? '') ? `; body \`${m.body.replace(/\r?\n/g, ' ').trim()}\`` : m.body ? `; body ${m.body.length} B` : '';
        mark(attempt, `← ${m.method}${notable(m) ? ` (${notable(m)})` : ''}${body} → 200`);
      }
    }
  };

  const openStation = async () => {
    const s = createSocket('udp4');
    s.on('message', onSip);
    await new Promise<void>((ok) => s.bind(SIP_PORT, '0.0.0.0', ok));
    sip = s;
  };
  await openStation();

  // ---- the run
  const stopped = { by: '' };
  const onSigint = () => {
    stopped.by = 'Ctrl+C';
  };
  process.on('SIGINT', onSigint);
  const room = option('room', '');
  const phones = option('phones', option('phone', '')).split(',').filter(Boolean);
  const phoneBook = '/ISAPI/VideoIntercom/PhoneNumberRecords';
  const searchPhoneBook = async () => {
    const res = await client.request('POST', `${phoneBook}/phoneSearch?format=json`, {
      contentType: 'application/json',
      body: json({ PhoneSearchDescription: { searchID: `recon${Date.now()}`, maxResults: 30, searchResultPosition: 0 } }),
    });
    const result = (JSON.parse(res.text) as { PhoneSearchResult?: { totalMatches?: number; PhoneNumberRecords?: Array<{ id?: string | number; roomNo?: string }> } }).PhoneSearchResult;
    return { res, total: result?.totalMatches ?? 0, records: result?.PhoneNumberRecords ?? [] };
  };
  const addedIds: Array<string | number> = [];
  let bookBefore = -1;
  const originalSip = await client.request('GET', '/ISAPI/System/Network/SIP/1');
  const abort = new AbortController();
  let events: Promise<unknown> = Promise.resolve();
  try {
    const put = await client.request('PUT', '/ISAPI/System/Network/SIP/1', {
      contentType: 'application/xml',
      body: `<?xml version="1.0" encoding="UTF-8"?><SIPServer version="2.0" ${ISAPI_NS}><id>1</id><Standard><enabled>true</enabled><registrar>${ip}</registrar><registrarPort>${SIP_PORT}</registrarPort><proxy>${ip}</proxy><proxyPort>${SIP_PORT}</proxyPort><userName>${ACCOUNT}</userName><displayName>recon</displayName><authID>${ACCOUNT}</authID><password>${password}</password><expires>${expires}</expires></Standard></SIPServer>`,
    });
    rec.log(`- SIP/1 → recon PC, account ${ACCOUNT}, expires ${expires}: ${kind(put)} ${status(put)}`);
    if (voipFirst || plan[0] === 'f') await setVoipFirst(null);
    if (room) {
      const before = await searchPhoneBook();
      bookBefore = before.total;
      const known = new Set(before.records.map((r) => String(r.id)));
      const add = await client.request('POST', `${phoneBook}?format=json`, {
        contentType: 'application/json',
        body: json({ PhoneNumberRecord: { roomNo: room, PhoneNumbers: phones.map((phoneNumber) => ({ phoneNumber })) } }),
      });
      rec.save(`intercom/sip/${samples}/phoneNumberRecords-add`, add);
      const after = await searchPhoneBook();
      for (const r of after.records) if (r.id !== undefined && !known.has(String(r.id))) addedIds.push(r.id);
      rec.log(`- phone book (${before.total} records before): room ${room} → ${phones.join(', ')}: ${kind(add)} ${status(add)}; new record id ${addedIds.join(', ') || 'not found'}`);
    }
    if (withEvents) {
      const stream = await openEventStream('subscribe', abort.signal, rec);
      let partIndex = 0;
      if (stream) {
        events = consumeStream(stream, seconds + 60, abort, (part) => {
          if (/heartbeat/i.test(part.text ?? '')) return;
          const talkCmd = /"cmdType"\s*:\s*"([^"]+)"/.exec(part.text ?? '')?.[1];
          const targetUnit = /"target"\s*:\s*(\{[^}]*\})/.exec(part.text ?? '')?.[1]?.replace(/\s+/g, '');
          mark(current, `stream: ${describePart(part)}${talkCmd ? ` cmdType=${talkCmd}` : ''}${targetUnit ? ` target=${targetUnit}` : ''}`);
          if (part.text !== undefined && /voiceTalkEvent/.test(part.text)) {
            partIndex += 1;
            rec.save(`intercom/sip/${samples}/stream-part-${String(partIndex).padStart(3, '0')}`, { text: part.text, contentType: 'application/json' });
          }
        });
      }
    }
    if (outageAt >= 0) {
      setTimeout(() => {
        sip?.close();
        sip = null;
        mark(null, `station DOWN (UDP ${SIP_PORT} closed) for ${outageSeconds} s`);
        setTimeout(() => {
          nonce = randomBytes(12).toString('hex');
          void openStation().then(() => mark(null, 'station UP again, fresh nonce (registration forgotten)'));
        }, outageSeconds * 1000);
      }, outageAt * 1000);
    }
    console.log('>>> waiting for REGISTER');
    announceNext();
    const statusContext = new DigestContext();
    let lastRegister = '';
    let lastCallStatus = '';
    let polledAt = -10;
    while (at() < seconds) {
      if (stopFile && existsSync(stopFile)) stopped.by = `stop file ${stopFile}`;
      if (stopped.by) break;
      if (doneAt >= 0 && at() - doneAt >= 10) break;
      // --call-status: does the terminal's own call state (idle/ring/onCall) follow the SIP call?
      if (callStatusPoll && current) {
        const cs = await client.request('GET', '/ISAPI/VideoIntercom/callStatus?format=json', { context: statusContext });
        const state = /"status"\s*:\s*"([^"]+)"/.exec(cs.text)?.[1] ?? `HTTP ${cs.status}`;
        if (state !== lastCallStatus) mark(current, `terminal: callStatus ${lastCallStatus || '(start)'} → ${state}`);
        lastCallStatus = state;
      }
      if (at() - polledAt >= 5) {
        polledAt = at();
        const st = await client.request('GET', '/ISAPI/System/Network/SIP/1', { context: statusContext });
        const reg = /<registerStatus>([^<]*)/.exec(st.text)?.[1] ?? `HTTP ${st.status}`;
        if (reg !== lastRegister) mark(null, `terminal: registerStatus ${lastRegister || '(start)'} → ${reg}`);
        lastRegister = reg;
      }
      await sleep(500);
    }
    if (stopped.by) rec.log(`- stopped by ${stopped.by} at ${at()} s`);
  } finally {
    process.off('SIGINT', onSigint);
    for (const leg of legs.values()) {
      if (leg.ended) continue;
      if (leg.answered) inDialog(leg, 'BYE');
      leg.ended = true;
      clearTimeout(leg.retransmit);
    }
    for (const id of addedIds) {
      const del = await client.request('DELETE', `${phoneBook}/${id}?format=json`);
      rec.log(`- phone book record ${id} deleted: ${kind(del)} ${status(del)}`);
    }
    await restorePriority(null);
    const back = await client.request('PUT', '/ISAPI/System/Network/SIP/1', { contentType: 'application/xml', body: originalSip.text });
    rec.log(`- SIP/1 restored: ${kind(back)} ${status(back)}`);
    abort.abort();
    await events;
    // Reassigned inside callbacks (--outage-at): TS narrows the `let` to its initial null.
    (sip as Socket | null)?.close();
    video.close();
    rtp.close();
    // Read back: what the run changed must be as before.
    const pick = (xml: string, name: string) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1] ?? '-';
    const sipNow = await client.request('GET', '/ISAPI/System/Network/SIP/1');
    const same = ['enabled', 'registrar', 'userName', 'expires'].every((n) => pick(sipNow.text, n) === pick(originalSip.text, n));
    rec.log(`- check SIP/1: enabled ${pick(sipNow.text, 'enabled')}, same as before: ${same}`);
    if (originalPriority !== null) {
      const now = await client.request('GET', '/ISAPI/VideoIntercom/callPriority?format=json');
      rec.log(`- check callPriority same as before: ${JSON.stringify(JSON.parse(now.text)) === JSON.stringify(JSON.parse(originalPriority))}`);
    }
    if (bookBefore >= 0) rec.log(`- check phone book: ${(await searchPhoneBook()).total} records (before: ${bookBefore})`);
  }
  for (const attempt of attempts) {
    rec.log('');
    rec.log(`## Call ${attempt.n} — \`${attempt.variant}\`: ${VARIANTS[attempt.variant]}`);
    rec.log('');
    rec.log(`- legs: ${attempt.legs.map((l) => `«${l.number}» ${l.answered ? 'answered, ' : ''}${l.endedBy}`).join('; ')}`);
    rec.log(`- audio RTP from the terminal: ${attempt.audio.summary(attempt.answeredAt)}`);
    rec.log(`- video RTP from the terminal: ${attempt.video.summary(attempt.answeredAt)}`);
    rec.log('- at the terminal (person): …');
    rec.log('');
    rec.log('| t, s | what |');
    rec.log('|---|---|');
    for (const line of attempt.timeline) rec.log(line);
  }
  rec.log('');
  rec.log('## Station');
  rec.log('');
  rec.log('| t, s | what |');
  rec.log('|---|---|');
  for (const line of station) rec.log(line);
  rec.flush(`intercom/sip-probe-${samples}`);
}

/** m-lines, codecs and directions of an SDP — no addresses. */
function sdpSummary(sdp: string): string {
  return sdp
    .split(/\r?\n/)
    .filter((l) => /^(m=|a=rtpmap|a=fmtp|a=sendrecv|a=recvonly|a=sendonly|a=inactive|a=ptime)/.test(l))
    .join(' · ');
}
