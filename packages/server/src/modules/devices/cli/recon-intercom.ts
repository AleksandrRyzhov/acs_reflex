/**
 * Intercom reconnaissance (step 173, [GATE]): call, two-way audio and RTSP on
 * a live terminal. Wired into isapi-recon.ts:
 *
 *   intercom-read                       VideoIntercom / SIP / TwoWayAudio / Streaming reads (GET only)
 *   intercom-call [--seconds 60]        subscribeEvent + callStatus every 500 ms, timeline;
 *                 [--answer-after N] [--reject-after N] [--hangup-after N]
 *                                       (s after the call starts: voiceTalkEvent `request` or callStatus `ring`)
 *                 [--cap-pic on|off]    AcsCfg.uploadCapPicWhenCallEnabled for the run, restored after
 *                 [--talk]              after `answer`: 4 beeps through TwoWayAudio
 *                 [--samples call]      sample folder under intercom/ (one per experiment)
 *   intercom-talk [--seconds 10]        TwoWayAudio open → PUT audioData (1 kHz µ-law tone) ‖ GET audioData → close
 *                 [--mode length|chunked|pieces] [--chunk 160] [--prebuffer-ms 0] [--declare-seconds N] [--beeps] [--parallel] [--open-door-at N]
 *   rtsp-probe    [--channel 101] [--seconds 10] [--sessions N] [--door-every N] [--audio-track on|off]
 *
 * Nothing of the media is kept: video — NAL types, sizes, intervals; audio —
 * sizes and intervals; the terminal's microphone is never written anywhere.
 * SDP is saved with addresses masked. Password and Authorization are never
 * printed; the first refused login stops the command (AuthRefusedError).
 */
import { Socket } from 'node:net';
import { randomBytes } from 'node:crypto';

import { client, json, kind, option, type Recorder, recorder, sleep, status } from './recon-common';
import { AuthRefusedError, DigestContext, digestAuthorization, parseChallenge, type DigestChallenge, type ReconResponse } from './recon-http';
import { consumeStream, describePart, openEventStream } from './recon-stream';

const ISAPI_NS = 'xmlns="http://www.isapi.org/ver20/XMLSchema"';
const flag = (name: string) => process.argv.includes(`--${name}`);
const round = (n: number, digits = 1) => Math.round(n * 10 ** digits) / 10 ** digits;

// ---------------------------------------------------------------- intercom-read

type ReadItem = { name: string; path: string; both?: boolean };

/** `both` — also the other representation (with/without ?format=json): the terminal is inconsistent (В1). */
const INTERCOM_READS: ReadItem[] = [
  { name: 'capabilities', path: '/ISAPI/VideoIntercom/capabilities', both: true },
  { name: 'deviceId', path: '/ISAPI/VideoIntercom/deviceId', both: true },
  { name: 'deviceId-capabilities', path: '/ISAPI/VideoIntercom/deviceId/capabilities', both: true },
  { name: 'keyCfg', path: '/ISAPI/VideoIntercom/keyCfg', both: true },
  { name: 'keyCfg-1', path: '/ISAPI/VideoIntercom/keyCfg/1', both: true },
  { name: 'keyCfg-2', path: '/ISAPI/VideoIntercom/keyCfg/2', both: true },
  { name: 'keyCfg-capabilities', path: '/ISAPI/VideoIntercom/keyCfg/capabilities', both: true },
  { name: 'callPriority', path: '/ISAPI/VideoIntercom/callPriority', both: true },
  { name: 'callPriority-capabilities', path: '/ISAPI/VideoIntercom/callPriority/capabilities', both: true },
  { name: 'callCfg', path: '/ISAPI/VideoIntercom/callCfg', both: true },
  { name: 'callCfg-capabilities', path: '/ISAPI/VideoIntercom/callCfg/capabilities', both: true },
  { name: 'callSignal-capabilities', path: '/ISAPI/VideoIntercom/callSignal/capabilities', both: true },
  { name: 'callStatus', path: '/ISAPI/VideoIntercom/callStatus', both: true },
  { name: 'callStatus-capabilities', path: '/ISAPI/VideoIntercom/callStatus/capabilities', both: true },
  { name: 'callerInfo-capabilities', path: '/ISAPI/VideoIntercom/callerInfo/capabilities', both: true },
  { name: 'operationTime', path: '/ISAPI/VideoIntercom/operationTime', both: true },
  { name: 'operationTime-capabilities', path: '/ISAPI/VideoIntercom/operationTime/capabilities', both: true },
  { name: 'deviceCommunication', path: '/ISAPI/VideoIntercom/deviceCommunication', both: true },
  { name: 'deviceCommunication-capabilities', path: '/ISAPI/VideoIntercom/deviceCommunication/capabilities', both: true },
  { name: 'workStatus', path: '/ISAPI/VideoIntercom/WorkStatus', both: true },
  { name: 'sip', path: '/ISAPI/System/Network/SIP', both: true },
  { name: 'sip-capabilities', path: '/ISAPI/System/Network/SIP/capabilities', both: true },
  { name: 'sip-status', path: '/ISAPI/System/Network/SIP/1/SIPInfo' },
  { name: 'ehome', path: '/ISAPI/System/Network/Ehome', both: true },
  { name: 'ehome-capabilities', path: '/ISAPI/System/Network/Ehome/capabilities', both: true },
  { name: 'twoWayAudio-channels', path: '/ISAPI/System/TwoWayAudio/channels', both: true },
  { name: 'twoWayAudio-channel1', path: '/ISAPI/System/TwoWayAudio/channels/1' },
  { name: 'twoWayAudio-channel1-capabilities', path: '/ISAPI/System/TwoWayAudio/channels/1/capabilities' },
  { name: 'twoWayAudio-capabilities', path: '/ISAPI/System/TwoWayAudio/channels/capabilities' },
  { name: 'streaming-channels', path: '/ISAPI/Streaming/channels' },
  { name: 'streaming-channel101', path: '/ISAPI/Streaming/channels/101' },
  { name: 'streaming-channel101-capabilities', path: '/ISAPI/Streaming/channels/101/capabilities' },
  { name: 'streaming-status', path: '/ISAPI/Streaming/status' },
  { name: 'adminAccesses', path: '/ISAPI/Security/adminAccesses' },
  { name: 'acsCfg', path: '/ISAPI/AccessControl/AcsCfg?format=json' },
  // Dialing a room number (step 173, Д13): where the terminal keeps numbers and SIP phones.
  { name: 'phoneCfg', path: '/ISAPI/VideoIntercom/PhoneCfg', both: true },
  { name: 'phoneCfg-capabilities', path: '/ISAPI/VideoIntercom/PhoneCfg/capabilities', both: true },
  { name: 'autoAcceptCfg', path: '/ISAPI/VideoIntercom/AutoAcceptCfg', both: true },
  { name: 'autoAcceptCfg-capabilities', path: '/ISAPI/VideoIntercom/AutoAcceptCfg/capabilities', both: true },
  { name: 'audioVideoParams', path: '/ISAPI/VideoIntercom/AudioVideoParams', both: true },
  { name: 'positionInfo', path: '/ISAPI/VideoIntercom/positionInfo', both: true },
  { name: 'sip-triggerSipPhoneList', path: '/ISAPI/System/Network/SIP/TriggerSipPhoneList', both: true },
  { name: 'sip-triggerSipPhoneList-capabilities', path: '/ISAPI/System/Network/SIP/TriggerSipPhoneList/capabilities', both: true },
  { name: 'sip-1-triggerSipPhoneList', path: '/ISAPI/System/Network/SIP/1/TriggerSipPhoneList', both: true },
  { name: 'triggerSipPhoneList', path: '/ISAPI/VideoIntercom/TriggerSipPhoneList', both: true },
  { name: 'sipPhoneList', path: '/ISAPI/VideoIntercom/SIPPhoneList', both: true },
  { name: 'sip-1', path: '/ISAPI/System/Network/SIP/1' },
  { name: 'sip-1-capabilities', path: '/ISAPI/System/Network/SIP/1/capabilities' },
  // Paths found in the terminal's own web UI (step 173, Д13): number → direct SIP address, phone book.
  { name: 'sip-p2pCallInfo-capabilities', path: '/ISAPI/System/Network/SIP/SIPMgr/SIPP2PCallInfo/capabilities?format=json' },
  { name: 'sip-p2pParams', path: '/ISAPI/System/Network/SIP/SIPMgr/SIPP2PParams?format=json' },
  { name: 'sip-p2pParams-capabilities', path: '/ISAPI/System/Network/SIP/SIPMgr/SIPP2PParams/capabilities?format=json' },
  { name: 'phoneNumberRecords-capabilities', path: '/ISAPI/VideoIntercom/PhoneNumberRecords/capabilities?format=json' },
  { name: 'phoneNumberRecords-searchProfile', path: '/ISAPI/VideoIntercom/PhoneNumberRecords/phoneSearch/profile?format=json' },
  { name: 'dialUpInfo', path: '/ISAPI/VideoIntercom/CallObjectMgr/DialUpInfo?format=json' },
  { name: 'callForwarding', path: '/ISAPI/VideoIntercom/callForwarding?format=json' },
  { name: 'callForwarding-capabilities', path: '/ISAPI/VideoIntercom/callForwarding/capabilities?format=json' },
  { name: 'intercomProtocolType', path: '/ISAPI/VideoIntercom/IntercomProtocolType' },
  { name: 'intercomProtocolType-capabilities', path: '/ISAPI/VideoIntercom/IntercomProtocolType/capabilities' },
  { name: 'deviceId-newCallNumber', path: '/ISAPI/VideoIntercom/deviceId?type=newCallNumber' },
  { name: 'relatedDeviceInfo-capabilities', path: '/ISAPI/VideoIntercom/RelatedDeviceMgr/SearchRelatedDeviceInfo/capabilities?format=json' },
  { name: 'systemSwitchCfg', path: '/ISAPI/VideoIntercom/SystemSwitchCfg' },
  { name: 'systemSwitchCfg-capabilities', path: '/ISAPI/VideoIntercom/SystemSwitchCfg/capabilities' },
];

function otherRepresentation(path: string): string {
  if (path.includes('?format=json')) return path.replace(/[?&]format=json/, '');
  return `${path}${path.includes('?') ? '&' : '?'}format=json`;
}

export async function commandIntercomRead(): Promise<void> {
  const rec = await recorder();
  rec.log('# intercom-read (step 173, Д1, Д4)');
  rec.log('');
  rec.log('| Sample | Request | Result | ResponseStatus |');
  rec.log('|---|---|---|---|');
  const context = new DigestContext();
  for (const item of INTERCOM_READS) {
    const variants = item.both ? [item.path, otherRepresentation(item.path)] : [item.path];
    for (const [i, path] of variants.entries()) {
      const res = await client.request('GET', path, { context });
      const name = `intercom/read/${i === 0 ? item.name : `${item.name}.alt`}`;
      rec.save(name, res);
      rec.log(`| ${name.replace('intercom/', '')} | \`GET ${path}\` | ${kind(res)} | ${status(res)} |`);
    }
  }
  rec.flush('intercom/intercom-read');
}

// ---------------------------------------------------------------- intercom-call

/** `idle` / `ring` / `onCall` from JSON `CallStatus.status` or XML `<status>`. */
function callState(res: ReconResponse): string {
  return (
    /"CallStatus"[\s\S]*?"status"\s*:\s*"([^"]+)"/.exec(res.text)?.[1] ??
    /<CallStatus[\s\S]*?<status>([^<]+)<\/status>/.exec(res.text)?.[1] ??
    `HTTP ${res.status} ${status(res)}`
  );
}

async function callSignal(cmdType: string, context: DigestContext): Promise<ReconResponse> {
  return client.request('PUT', '/ISAPI/VideoIntercom/callSignal?format=json', {
    context,
    body: json({ CallSignal: { cmdType } }),
    contentType: 'application/json',
  });
}

/** AcsCfg.uploadCapPicWhenCallEnabled for the run (Д11); returns the restore action. */
async function setCallCapPic(rec: Recorder, enabled: boolean): Promise<() => Promise<void>> {
  const read = await client.request('GET', '/ISAPI/AccessControl/AcsCfg?format=json');
  const cfg = (JSON.parse(read.text) as { AcsCfg: Record<string, unknown> }).AcsCfg;
  const original = cfg.uploadCapPicWhenCallEnabled;
  const put = async (value: unknown) =>
    client.request('PUT', '/ISAPI/AccessControl/AcsCfg?format=json', {
      body: json({ AcsCfg: { ...cfg, uploadCapPicWhenCallEnabled: value } }),
      contentType: 'application/json',
    });
  const set = await put(enabled);
  rec.log(`- AcsCfg.uploadCapPicWhenCallEnabled: was ${String(original)}, set ${enabled} → ${kind(set)} ${status(set)}`);
  return async () => {
    const back = await put(original);
    rec.log(`- AcsCfg.uploadCapPicWhenCallEnabled restored to ${String(original)} → ${kind(back)} ${status(back)}`);
  };
}

export async function commandIntercomCall(): Promise<void> {
  const rec = await recorder();
  const seconds = Number(option('seconds', '60'));
  const actions = (['answer', 'reject', 'hangUp'] as const)
    .map((cmd) => ({ cmd, after: Number(option(`${cmd === 'hangUp' ? 'hangup' : cmd}-after`, '-1')) }))
    .filter((a) => a.after >= 0);
  const capPic = option('cap-pic', '');
  // --samples <dir>: a separate folder per experiment, so committed samples are not overwritten.
  const samples = option('samples', 'call');
  rec.log(`# intercom-call (${seconds} s; ${actions.map((a) => `${a.cmd} +${a.after}s after ring`).join(', ') || 'no signals'}${capPic ? `; cap-pic ${capPic}` : ''})`);
  rec.log('');
  const restore = capPic ? await setCallCapPic(rec, capPic === 'on') : undefined;
  const started = performance.now();
  const at = () => round((performance.now() - started) / 1000);
  const startedAt = new Date();
  const timeline: string[] = [];
  const mark = (line: string) => {
    timeline.push(`| ${at()} | ${line} |`);
    console.log(`  +${at()}s ${line}`);
  };

  const abort = new AbortController();
  const stream = await openEventStream(option('mode', 'subscribe'), abort.signal, rec);
  console.log('>>> listening: press the call button on the terminal');
  let partIndex = 0;
  // callStatus stays `idle` during a call to the center (step 173, 3rd press):
  // the call is seen only as voiceTalkEvent in the stream — it starts the clock too.
  let ringAt = -1;
  const consumed = stream
    ? consumeStream(stream, seconds, abort, (part) => {
        if (/heartbeat/i.test(part.text ?? '')) return;
        const talkCmd = /"eventType"\s*:\s*"voiceTalkEvent"[\s\S]*?"cmdType"\s*:\s*"([^"]+)"/.exec(part.text ?? '')?.[1];
        if (talkCmd === 'request' && ringAt < 0) ringAt = at();
        // Whom the visitor called: center or a dialed number (room) — no personal data in it.
        const target = /"target"\s*:\s*(\{[^}]*\})/.exec(part.text ?? '')?.[1]?.replace(/\s+/g, '');
        mark(`stream: ${describePart(part)}${talkCmd ? ` cmdType=${talkCmd}` : ''}${target ? ` target=${target}` : ''}${part.text === undefined ? ` — ${part.headers.replace(/\r?\n/g, '; ')}` : ''}`);
        if (part.text !== undefined) {
          partIndex += 1;
          rec.save(`intercom/${samples}/stream-part-${String(partIndex).padStart(3, '0')}`, {
            text: part.text,
            contentType: /xml/i.test(part.headers) ? 'application/xml' : 'application/json',
          });
        }
      })
    : sleep(seconds * 1000).then(() => ({ parts: [], ended: 'no stream' }));

  const poll = new DigestContext();
  const signals = new DigestContext();
  let last = '';
  const fired = new Set<string>();
  let polls = 0;
  let callerSaved = false;
  while (at() < seconds) {
    const res = await client.request('GET', '/ISAPI/VideoIntercom/callStatus?format=json', { context: poll });
    polls += 1;
    const state = callState(res);
    if (state !== last) {
      mark(`callStatus: ${last || '(start)'} → ${state}`);
      if (polls === 1) rec.save(`intercom/${samples}/callStatus-first`, res);
      else rec.save(`intercom/${samples}/callStatus-${state}`, res);
      last = state;
      if (state === 'ring' && ringAt < 0) ringAt = at();
    }
    if (ringAt >= 0 && !callerSaved) {
      callerSaved = true;
      const caller = await client.request('GET', '/ISAPI/VideoIntercom/callerInfo?format=json', { context: signals });
      rec.save(`intercom/${samples}/callerInfo-during-ring`, caller);
      mark(`callerInfo: ${kind(caller)} ${status(caller)}`);
    }
    for (const action of actions) {
      if (ringAt < 0 || fired.has(action.cmd) || at() - ringAt < action.after) continue;
      fired.add(action.cmd);
      const r = await callSignal(action.cmd, signals);
      rec.save(`intercom/${samples}/callSignal-${action.cmd}`, r);
      mark(`callSignal ${action.cmd} (in state ${last}) → ${kind(r)} ${status(r)}, ${r.elapsedMs} ms`);
      // --talk: is the answered call's audio the same TwoWayAudio session (step 178)?
      if (action.cmd === 'answer' && flag('talk')) void beepsInCall(rec, mark);
    }
    await sleep(500);
  }
  abort.abort();
  const { ended } = await consumed;
  rec.log(`- stream ended: ${ended}; callStatus polled ${polls} times`);
  rec.log('');
  rec.log('| t, s | what |');
  rec.log('|---|---|');
  for (const line of timeline) rec.log(line);
  if (restore) await restore();
  await journalSince(rec, startedAt, `intercom/${samples}/journal`);
  rec.flush(`intercom/intercom-call${capPic ? `-cap-pic-${capPic}` : ''}${samples === 'call' ? '' : `-${samples}`}`);
}

type AcsEventItem = { serialNo?: number; major?: number; minor?: number; time?: string; currentVerifyMode?: string };

/** Journal rows of the run (Д2: which major/minor a call writes). */
async function journalSince(rec: Recorder, since: Date, sample: string): Promise<void> {
  rec.log('\n## Journal for the same period\n');
  const fmt = (d: Date) => new Date(d.getTime() + 3 * 3600_000).toISOString().slice(0, 19) + '+03:00';
  const res = await client.request('POST', '/ISAPI/AccessControl/AcsEvent?format=json', {
    body: json({
      AcsEventCond: {
        searchID: `recon-${Date.now()}`,
        searchResultPosition: 0,
        maxResults: 30,
        major: 0,
        minor: 0,
        startTime: fmt(new Date(since.getTime() - 5000)),
        endTime: fmt(new Date(Date.now() + 60_000)),
      },
    }),
    contentType: 'application/json',
  });
  rec.save(sample, res);
  const list = (JSON.parse(res.text) as { AcsEvent?: { InfoList?: AcsEventItem[] } }).AcsEvent?.InfoList ?? [];
  for (const e of list) {
    rec.log(`- serial ${e.serialNo} ${e.major}/0x${(e.minor ?? 0).toString(16)} ${e.time}${e.currentVerifyMode ? ` ${e.currentVerifyMode}` : ''}`);
  }
  if (list.length === 0) rec.log('- none');
}

// ---------------------------------------------------------------- intercom-talk

/** G.711 µ-law encoder (ITU-T G.711, 14-bit magnitude with bias). */
export function linearToMulaw(sample: number): number {
  const BIAS = 0x84;
  const CLIP = 32635;
  const sign = sample < 0 ? 0x80 : 0;
  let magnitude = Math.min(Math.abs(Math.round(sample)), CLIP) + BIAS;
  let exponent = 7;
  for (let mask = 0x4000; (magnitude & mask) === 0 && exponent > 0; mask >>= 1) exponent -= 1;
  const mantissa = (magnitude >> (exponent + 3)) & 0x0f;
  return ~(sign | (exponent << 4) | mantissa) & 0xff;
}

export function mulawToLinear(byte: number): number {
  const u = ~byte & 0xff;
  const magnitude = ((((u & 0x0f) << 3) + 0x84) << ((u >> 4) & 0x07)) - 0x84;
  return u & 0x80 ? -magnitude : magnitude;
}

/**
 * Level and «is our 1 kHz tone there» per 20 ms block (Goertzel), so a speaker
 * → microphone echo proves the tone is played (Д5, Д9) without keeping sound:
 * only two numbers per block survive.
 */
export class ToneMeter {
  private block: number[] = [];
  readonly levels: number[] = [];
  toneBlocks = 0;

  push(bytes: Uint8Array): void {
    for (const b of bytes) {
      this.block.push(mulawToLinear(b));
      if (this.block.length === 160) this.measure();
    }
  }

  private measure(): void {
    const coeff = 2 * Math.cos((2 * Math.PI * 1000) / 8000);
    let s1 = 0;
    let s2 = 0;
    let energy = 0;
    for (const x of this.block) {
      const s = x + coeff * s1 - s2;
      s2 = s1;
      s1 = s;
      energy += x * x;
    }
    const n = this.block.length;
    const power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
    const rms = Math.sqrt(energy / n);
    const dbfs = rms > 0 ? 20 * Math.log10(rms / 32768) : -120;
    this.levels.push(dbfs);
    // A pure tone gives ratio 1; speech or noise — well below.
    if (energy > 0 && power / ((n * energy) / 2) > 0.5 && dbfs > -50) this.toneBlocks += 1;
    this.block = [];
  }

  summary(): string {
    const s = [...this.levels].sort((a, b) => a - b);
    if (s.length === 0) return 'no audio';
    return `level median ${round(s[s.length >> 1]!, 0)} dBFS, max ${round(s.at(-1)!, 0)} dBFS; 1 kHz tone in ${this.toneBlocks} of ${s.length} blocks of 20 ms`;
  }
}

/** `seconds` of a 1 kHz tone at 8 kHz, µ-law — generated, nothing recorded. */
function tone(seconds: number): Uint8Array {
  const out = new Uint8Array(Math.round(seconds * 8000));
  for (let n = 0; n < out.length; n++) out[n] = linearToMulaw(8000 * Math.sin((2 * Math.PI * 1000 * n) / 8000));
  return out;
}

/** `count` beeps of 0.5 s with 0.5 s of silence: a listener counts them and times them (speed, repeats). */
export function beeps(count: number): Uint8Array {
  const out = tone(count);
  for (let n = 0; n < out.length; n++) if (n % 8000 >= 4000) out[n] = linearToMulaw(0);
  return out;
}

type RawHttpResult = { status: string; headersAt: number; contentType: string; elapsedMs: number; sent: number; note: string };

/**
 * PUT with a paced body over a raw socket: `fetch` would buffer or refuse a
 * streamed body with digest, and the transfer framing itself is the question
 * (Д5). Authorization comes from a fresh challenge in `context` (nonce ~3 s).
 */
async function pacedPut(
  path: string,
  data: Uint8Array,
  chunk: number,
  framing: 'length' | 'chunked',
  context: DigestContext,
  prebufferMs: number,
  declaredLength = 0,
): Promise<RawHttpResult> {
  // A fresh context: this GET does the handshake, its challenge signs the PUT.
  await client.request('GET', '/ISAPI/System/TwoWayAudio/channels', { context });
  const challenge = context.challenge as DigestChallenge | null;
  if (!challenge) throw new Error('no digest challenge for audioData');
  context.nc += 1;
  const authorization = digestAuthorization(challenge, client.target.login, client.target.password, 'PUT', path, context.nc, randomBytes(8).toString('hex'));
  const socket = new Socket();
  const started = performance.now();
  let response = '';
  let headersAt = -1;
  const closed = new Promise<string>((done) => {
    socket.on('data', (b: Buffer) => {
      if (headersAt < 0) headersAt = Math.round(performance.now() - started);
      // Response of a PUT: a ResponseStatus, no audio — but only the status line and headers are kept.
      response += b.toString('latin1');
    });
    socket.on('close', () => done('closed'));
    socket.on('error', (e) => done(`error: ${e.message}`));
  });
  await new Promise<void>((ok, fail) => {
    socket.once('error', fail);
    socket.connect(client.target.scheme === 'https' ? 443 : 80, client.target.host, () => ok());
  });
  const head = [
    `PUT ${path} HTTP/1.1`,
    `Host: ${client.target.host}`,
    `Authorization: ${authorization}`,
    'Content-Type: application/octet-stream',
    framing === 'length' ? `Content-Length: ${Math.max(data.length, declaredLength)}` : 'Transfer-Encoding: chunked',
    'Connection: close',
    '',
    '',
  ].join('\r\n');
  socket.write(head);
  let sent = 0;
  let note = '';
  const intervalMs = (chunk / 8000) * 1000;
  let sentBeforeAnswer = -1;
  for (let offset = 0; offset < data.length; offset += chunk) {
    // The terminal may answer 200 at once and keep reading the body (Д5) — only a close stops us.
    if (headersAt >= 0 && sentBeforeAnswer < 0) sentBeforeAnswer = sent;
    if (socket.destroyed) {
      note = `terminal closed the connection after ${sent} B of ${data.length}`;
      break;
    }
    const piece = data.subarray(offset, offset + chunk);
    socket.write(framing === 'length' ? piece : Buffer.concat([Buffer.from(`${piece.length.toString(16)}\r\n`), piece, Buffer.from('\r\n')]));
    sent += piece.length;
    // --prebuffer-ms: the first N ms go at once (a dropout ~1 s into a strictly paced tone, Д5).
    const wait = started + ((offset + chunk) / chunk) * intervalMs - prebufferMs - performance.now();
    if (wait > 0) await sleep(wait);
  }
  if (framing === 'chunked' && !socket.destroyed) socket.write('0\r\n\r\n');
  const sentAt = Math.round(performance.now() - started);
  // A talk of unknown length declares more than it sends and drops the connection (step 176).
  if (declaredLength > sent) socket.destroy();
  const timeout = setTimeout(() => socket.destroy(), 5000);
  const end = await closed;
  clearTimeout(timeout);
  const closedAt = Math.round(performance.now() - started);
  note = [
    note,
    sentBeforeAnswer >= 0 ? `answer came after ${sentBeforeAnswer} B sent` : '',
    `body sent by ${sentAt} ms, connection ${end} at ${closedAt} ms${closedAt - sentAt >= 4900 ? ' (our 5 s timeout)' : ''}`,
    `response headers: ${response.split('\r\n\r\n')[0]!.split('\r\n').slice(1).map((h) => h.split(':')[0]).join(', ')}`,
  ]
    .filter(Boolean)
    .join('; ');
  const statusLine = response.split('\r\n')[0] || `(no response, ${end})`;
  const contentType = /\r\ncontent-type:\s*([^\r]+)/i.exec(response)?.[1] ?? '';
  const bodyStatus = status({ text: response.split('\r\n\r\n').slice(1).join('\r\n\r\n') } as ReconResponse);
  if (/ 401 /.test(statusLine)) throw new AuthRefusedError({ path, hadCredentials: true, challenge: null, body: '' });
  return { status: `${statusLine} ${bodyStatus}`.trim(), headersAt, contentType, elapsedMs: Math.round(performance.now() - started), sent, note };
}

/** GET audioData: only sizes and arrival intervals; the bytes are dropped at once. */
async function listenAudio(path: string, signal: AbortSignal, rec: Recorder): Promise<string> {
  const ctx = new DigestContext();
  try {
    const { res } = await client.openStream('GET', path, ctx, signal);
    const type = res.headers.get('content-type') ?? '';
    if (res.status !== 200) {
      const text = await res.text();
      rec.save('intercom/talk/audioData-get-refused', { text, contentType: type });
      return `HTTP ${res.status} ${status({ text } as ReconResponse)}`;
    }
    const reader = res.body!.getReader();
    const started = performance.now();
    let chunks = 0;
    let bytes = 0;
    let firstAt = -1;
    let lastAt = 0;
    let maxGap = 0;
    const sizes = new Map<number, number>();
    const meter = new ToneMeter();
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        meter.push(value);
        const now = performance.now() - started;
        if (firstAt < 0) firstAt = now;
        else maxGap = Math.max(maxGap, now - lastAt);
        lastAt = now;
        chunks += 1;
        bytes += value.length;
        sizes.set(value.length, (sizes.get(value.length) ?? 0) + 1);
      }
    } catch {
      // aborted by the caller
    }
    const top = [...sizes].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([s, n]) => `${s} B×${n}`).join(', ');
    const span = (lastAt - firstAt) / 1000;
    return `HTTP 200, \`${type}\`, transfer-encoding \`${res.headers.get('transfer-encoding') ?? '-'}\`; ${chunks} reads, ${bytes} B, first after ${Math.round(firstAt)} ms, ${span > 0 ? round(bytes / span, 0) : '?'} B/s, max gap ${Math.round(maxGap)} ms; read sizes: ${top}; ${meter.summary()}`;
  } catch (e) {
    return signal.aborted ? 'aborted before response' : `error: ${(e as Error).message}`;
  }
}

const TALK_BASE = '/ISAPI/System/TwoWayAudio/channels/1';

async function openTalk(rec: Recorder, name: string, context: DigestContext): Promise<{ res: ReconResponse; sessionId: string | null }> {
  const res = await client.request('PUT', `${TALK_BASE}/open`, { context });
  rec.save(`intercom/talk/${name}`, res);
  const sessionId = /<sessionId>([^<]+)<\/sessionId>/.exec(res.text)?.[1] ?? /"sessionId"\s*:\s*"?([^",}]+)/.exec(res.text)?.[1] ?? null;
  rec.log(`- ${name}: \`PUT ${TALK_BASE}/open\` → ${kind(res)} ${status(res)}, sessionId ${sessionId === null ? 'absent' : 'present'}, ${res.elapsedMs} ms`);
  return { res, sessionId };
}

async function closeTalk(rec: Recorder, name: string, sessionId: string | null, context: DigestContext): Promise<void> {
  const path = `${TALK_BASE}/close${sessionId ? `?sessionId=${sessionId}` : ''}`;
  // Once (a chunked PUT before it) close got no answer in 15 s — record it, don't crash.
  const res = await client.request('PUT', path, { context }).catch((e: Error) => e);
  if (res instanceof Error) {
    rec.log(`- ${name}: \`PUT ${TALK_BASE}/close\` → ${res.name}: ${res.message}`);
    return;
  }
  rec.save(`intercom/talk/${name}`, res);
  rec.log(`- ${name}: \`PUT ${TALK_BASE}/close\` → ${kind(res)} ${status(res)}, ${res.elapsedMs} ms`);
}

async function remoteOpenDoor(rec: Recorder, label: string): Promise<void> {
  const r = await client.request('PUT', '/ISAPI/AccessControl/RemoteControl/door/1', {
    contentType: 'application/xml',
    body: `<?xml version="1.0" encoding="UTF-8"?><RemoteControlDoor version="2.0" ${ISAPI_NS}><cmd>open</cmd></RemoteControlDoor>`,
  });
  // Wall clock of the answer: Д8 compares it with events.received_at of the dev server (same machine).
  rec.log(`- ${label}: remote door open → ${kind(r)} ${status(r)}, ${r.elapsedMs} ms, answered at ${new Date().toISOString()}`);
  console.log(`  >>> ${label}: remote door open HTTP ${r.status}`);
}

/** 4 beeps through TwoWayAudio inside an answered call; the listener at the terminal counts them. */
async function beepsInCall(rec: Recorder, mark: (line: string) => void): Promise<void> {
  const ctx = new DigestContext();
  const { res, sessionId } = await openTalk(rec, 'open-in-call', ctx);
  mark(`TwoWayAudio open in call → ${kind(res)} ${status(res)}`);
  if (res.status !== 200) return;
  const put = await pacedPut(`${TALK_BASE}/audioData${sessionId ? `?sessionId=${sessionId}` : ''}`, beeps(4), 160, 'length', new DigestContext(), 300);
  mark(`audioData 4 beeps in call: ${put.status}`);
  await closeTalk(rec, 'close-in-call', sessionId, ctx);
  mark('TwoWayAudio closed');
}

export async function commandIntercomTalk(): Promise<void> {
  const rec = await recorder();
  const seconds = Number(option('seconds', '10'));
  const mode = option('mode', 'length') as 'length' | 'chunked' | 'pieces';
  const chunk = Number(option('chunk', '160'));
  rec.log(`# intercom-talk (${seconds} s${flag('beeps') ? ` as ${seconds} beeps of 0.5 s` : ''}, mode ${mode}, chunk ${chunk} B = ${(chunk / 8) | 0} ms, prebuffer ${option('prebuffer-ms', '0')} ms${option('declare-seconds', '') ? `, Content-Length for ${option('declare-seconds', '')} s` : ''})`);
  rec.log('');
  const channel = await client.request('GET', '/ISAPI/System/TwoWayAudio/channels/1');
  rec.log(`- channel 1: ${kind(channel)}; audioCompressionType \`${/<audioCompressionType>([^<]*)/.exec(channel.text)?.[1] ?? '?'}\`, enabled \`${/<enabled>([^<]*)/.exec(channel.text)?.[1] ?? '?'}\``);

  const control = new DigestContext();
  const first = await openTalk(rec, 'open', control);
  if (first.res.status !== 200) {
    rec.flush(`intercom/intercom-talk-${mode}`);
    return;
  }
  try {
    if (flag('parallel')) {
      // Д12: voicetalkNums = 1 — what does a second open say while one is open?
      const second = await openTalk(rec, 'open-second', new DigestContext());
      if (second.res.status === 200) await closeTalk(rec, 'close-second', second.sessionId, new DigestContext());
    }
    const query = first.sessionId ? `?sessionId=${first.sessionId}` : '';
    const abort = new AbortController();
    const listening = listenAudio(`${TALK_BASE}/audioData${query}`, abort.signal, rec);
    const doorAt = Number(option('open-door-at', '0'));
    const doorTimer = doorAt > 0 ? setTimeout(() => void remoteOpenDoor(rec, `+${doorAt}s during talk`), doorAt * 1000) : undefined;
    console.log('>>> sending a 1 kHz tone: listen at the terminal speaker');
    const data = flag('beeps') ? beeps(seconds) : tone(seconds);
    const sendStarted = performance.now();
    if (mode === 'pieces') {
      // A PUT per 0.5 s: is a session fed by short separate requests?
      const piece = 4000;
      const results = new Map<string, number>();
      for (let offset = 0; offset < data.length; offset += piece) {
        const r = await client.request('PUT', `${TALK_BASE}/audioData${query}`, {
          context: control,
          body: data.subarray(offset, offset + piece),
          contentType: 'application/octet-stream',
        });
        const key = `${r.status} ${status(r)}`.trim();
        results.set(key, (results.get(key) ?? 0) + 1);
        const wait = sendStarted + ((offset + piece) / 8000) * 1000 - performance.now();
        if (wait > 0) await sleep(wait);
      }
      rec.log(`- audioData pieces of ${piece} B: ${[...results].map(([k, n]) => `${k} ×${n}`).join(', ')}`);
    } else {
      const put = await pacedPut(
        `${TALK_BASE}/audioData${query}`,
        data,
        chunk,
        mode,
        new DigestContext(),
        Number(option('prebuffer-ms', '0')),
        Number(option('declare-seconds', '0')) * 8000,
      );
      rec.log(`- PUT audioData (${mode}): ${put.status}; response headers at ${put.headersAt} ms; sent ${put.sent} of ${data.length} B in ${put.elapsedMs} ms${put.note ? `; ${put.note}` : ''}`);
    }
    await sleep(1000);
    abort.abort();
    clearTimeout(doorTimer);
    rec.log(`- GET audioData (terminal microphone, nothing kept): ${await listening}`);
  } finally {
    await closeTalk(rec, 'close', first.sessionId, control);
  }
  const after = await client.request('GET', '/ISAPI/VideoIntercom/callStatus?format=json');
  rec.log(`- callStatus after close: ${callState(after)}`);
  const suffix = [
    flag('parallel') ? 'parallel' : '',
    flag('beeps') ? 'beeps' : '',
    option('prebuffer-ms', '') ? `prebuffer${option('prebuffer-ms', '')}` : '',
    option('declare-seconds', '') ? `declare${option('declare-seconds', '')}s` : '',
  ].filter(Boolean);
  rec.flush(`intercom/intercom-talk-${[mode, ...suffix].join('-')}`);
}

// ---------------------------------------------------------------- rtsp-probe

type RtspResponse = { status: number; statusLine: string; headers: Map<string, string[]>; body: string; at: number };

/** Masks addresses and free-text owner fields of an SDP before it goes to the samples. */
export function maskSdp(sdp: string, host: string): string {
  return sdp
    .split(host)
    .join('<device>')
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, (ip) => (ip === '0.0.0.0' ? ip : '<ip>'))
    // The SIP offer puts the channel name (serial number tail) into the o= username.
    .replace(/^o=\S+\s+\d+\s+\d+/m, (line) => (line.startsWith('o=- ') ? 'o=- <session> <version>' : 'o=<user> <session> <version>'))
    .replace(/^([eu]=).*$/gm, '$1<masked>');
}

class VideoStats {
  packets = 0;
  bytes = 0;
  lost = 0;
  private lastSeq = -1;
  readonly nal = new Map<string, number>();
  readonly frameSizes: number[] = [];
  readonly frameTimestamps: number[] = [];
  readonly idrAt: number[] = [];
  private frameBytes = 0;
  private frameTs = -1;
  /** profile_idc, constraint flags, level_idc of the in-band SPS — the `avc1.PPCCLL` codec string (step 174). */
  readonly spsProfiles = new Set<string>();

  add(rtp: Uint8Array, payload: Uint8Array, arrivedAt: number): void {
    this.packets += 1;
    this.bytes += payload.length;
    if ((payload[0]! & 0x1f) === 7 && payload.length >= 4) {
      this.spsProfiles.add(`avc1.${[...payload.subarray(1, 4)].map((b) => b.toString(16).padStart(2, '0')).join('')}`);
    }
    const seq = (rtp[2]! << 8) | rtp[3]!;
    if (this.lastSeq >= 0 && seq !== ((this.lastSeq + 1) & 0xffff)) this.lost += (seq - this.lastSeq - 1 + 0x10000) & 0xffff;
    this.lastSeq = seq;
    const ts = ((rtp[4]! << 24) | (rtp[5]! << 16) | (rtp[6]! << 8) | rtp[7]!) >>> 0;
    if (ts !== this.frameTs) {
      if (this.frameTs >= 0) this.frameSizes.push(this.frameBytes);
      this.frameTimestamps.push(ts);
      this.frameTs = ts;
      this.frameBytes = 0;
    }
    this.frameBytes += payload.length;
    const type = payload[0]! & 0x1f;
    if (type === 28) {
      // FU-A: count the fragmented NAL once, at its start fragment.
      if (payload[1]! & 0x80) this.count(`FU-A(${payload[1]! & 0x1f})`, payload[1]! & 0x1f, arrivedAt);
    } else if (type === 24) {
      for (let i = 1; i + 2 < payload.length; ) {
        const size = (payload[i]! << 8) | payload[i + 1]!;
        this.count(`STAP-A(${payload[i + 2]! & 0x1f})`, payload[i + 2]! & 0x1f, arrivedAt);
        i += 2 + size;
      }
    } else {
      this.count(String(type), type, arrivedAt);
    }
  }

  private count(label: string, nalType: number, arrivedAt: number): void {
    this.nal.set(label, (this.nal.get(label) ?? 0) + 1);
    if (nalType === 5 && (this.idrAt.length === 0 || arrivedAt - this.idrAt.at(-1)! > 100)) this.idrAt.push(arrivedAt);
  }
}

class AudioStats {
  packets = 0;
  bytes = 0;
  lost = 0;
  readonly payloadTypes = new Set<number>();
  readonly sizes = new Map<number, number>();
  readonly gaps: number[] = [];
  readonly tsDeltas = new Map<number, number>();
  readonly meter = new ToneMeter();
  private lastSeq = -1;
  private lastAt = -1;
  private lastTs = -1;

  add(rtp: Uint8Array, payload: Uint8Array, arrivedAt: number): void {
    this.packets += 1;
    if ((rtp[1]! & 0x7f) === 0) this.meter.push(payload);
    this.bytes += payload.length;
    this.payloadTypes.add(rtp[1]! & 0x7f);
    this.sizes.set(payload.length, (this.sizes.get(payload.length) ?? 0) + 1);
    const seq = (rtp[2]! << 8) | rtp[3]!;
    if (this.lastSeq >= 0 && seq !== ((this.lastSeq + 1) & 0xffff)) this.lost += (seq - this.lastSeq - 1 + 0x10000) & 0xffff;
    this.lastSeq = seq;
    const ts = ((rtp[4]! << 24) | (rtp[5]! << 16) | (rtp[6]! << 8) | rtp[7]!) >>> 0;
    if (this.lastTs >= 0) this.tsDeltas.set(ts - this.lastTs, (this.tsDeltas.get(ts - this.lastTs) ?? 0) + 1);
    this.lastTs = ts;
    if (this.lastAt >= 0) this.gaps.push(arrivedAt - this.lastAt);
    this.lastAt = arrivedAt;
  }
}

/** RTP payload after the fixed header, CSRCs, extension and padding. */
function rtpPayload(rtp: Uint8Array): Uint8Array | null {
  if (rtp.length < 12 || rtp[0]! >> 6 !== 2) return null;
  let offset = 12 + (rtp[0]! & 0x0f) * 4;
  if (rtp[0]! & 0x10) {
    if (rtp.length < offset + 4) return null;
    offset += 4 + ((rtp[offset + 2]! << 8) | rtp[offset + 3]!) * 4;
  }
  const padding = rtp[0]! & 0x20 ? rtp[rtp.length - 1]! : 0;
  return offset <= rtp.length - padding ? rtp.subarray(offset, rtp.length - padding) : null;
}

/**
 * RTSP over TCP with interleaved RTP (RFC 2326 §10.12). Digest per RFC 2617
 * with the shared helper; the Authorization header is never printed.
 */
class RtspSession {
  private readonly socket = new Socket();
  private buffer = Buffer.alloc(0);
  private cseq = 0;
  private waiting: ((r: RtspResponse) => void) | null = null;
  private challenge: DigestChallenge | null = null;
  private nc = 0;
  private readonly started = performance.now();
  session = '';
  garbage = 0;
  rtcp = 0;
  closedBy = '';
  readonly channels = new Map<number, (rtp: Uint8Array, at: number) => void>();

  constructor(private readonly host: string) {}

  get elapsed(): number {
    return performance.now() - this.started;
  }

  async connect(port = 554): Promise<void> {
    this.socket.on('data', (b: Buffer) => this.onData(b));
    this.socket.on('close', () => {
      this.closedBy ||= 'terminal closed the connection';
      this.waiting?.({ status: 0, statusLine: 'closed', headers: new Map(), body: '', at: this.elapsed });
    });
    await new Promise<void>((ok, fail) => {
      this.socket.once('error', fail);
      this.socket.connect(port, this.host, () => ok());
    });
    this.socket.on('error', (e) => (this.closedBy ||= `error: ${e.message}`));
  }

  close(): void {
    this.closedBy ||= 'closed by us';
    this.socket.destroy();
  }

  private onData(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (;;) {
      if (this.buffer.length === 0) return;
      if (this.buffer[0] === 0x24) {
        if (this.buffer.length < 4) return;
        const length = this.buffer.readUInt16BE(2);
        if (this.buffer.length < 4 + length) return;
        const channel = this.buffer[1]!;
        const packet = new Uint8Array(this.buffer.subarray(4, 4 + length));
        this.buffer = this.buffer.subarray(4 + length);
        const handler = this.channels.get(channel);
        if (handler) handler(packet, this.elapsed);
        else this.rtcp += 1;
        continue;
      }
      if (this.buffer.subarray(0, 5).toString('latin1') === 'RTSP/') {
        const end = this.buffer.indexOf('\r\n\r\n');
        if (end < 0) return;
        const head = this.buffer.subarray(0, end).toString('latin1').split('\r\n');
        const headers = new Map<string, string[]>();
        for (const line of head.slice(1)) {
          const colon = line.indexOf(':');
          if (colon < 0) continue;
          const key = line.slice(0, colon).trim().toLowerCase();
          headers.set(key, [...(headers.get(key) ?? []), line.slice(colon + 1).trim()]);
        }
        const length = Number(headers.get('content-length')?.[0] ?? '0');
        if (this.buffer.length < end + 4 + length) return;
        const body = this.buffer.subarray(end + 4, end + 4 + length).toString('utf8');
        this.buffer = this.buffer.subarray(end + 4 + length);
        const statusLine = head[0] ?? '';
        const response = { status: Number(statusLine.split(' ')[1]), statusLine, headers, body, at: this.elapsed };
        const waiting = this.waiting;
        this.waiting = null;
        waiting?.(response);
        continue;
      }
      // Out of sync: skip a byte and count it (should stay 0).
      this.garbage += 1;
      this.buffer = this.buffer.subarray(1);
    }
  }

  async request(method: string, url: string, extra: Record<string, string> = {}): Promise<RtspResponse> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const lines = [`${method} ${url} RTSP/1.0`, `CSeq: ${++this.cseq}`, 'User-Agent: reflex-recon'];
      if (this.session) lines.push(`Session: ${this.session}`);
      for (const [k, v] of Object.entries(extra)) lines.push(`${k}: ${v}`);
      const sentCredentials = this.challenge !== null;
      if (this.challenge) {
        this.nc += 1;
        lines.push(`Authorization: ${digestAuthorization(this.challenge, client.target.login, client.target.password, method, url, this.nc, randomBytes(8).toString('hex'))}`);
      }
      const answer = new Promise<RtspResponse>((done) => (this.waiting = done));
      this.socket.write(`${lines.join('\r\n')}\r\n\r\n`);
      const res = await Promise.race([
        answer,
        sleep(10_000).then(() => ({ status: 0, statusLine: 'timeout', headers: new Map(), body: '', at: this.elapsed }) as RtspResponse),
      ]);
      if (res.status !== 401) return res;
      const offers = res.headers.get('www-authenticate') ?? [];
      const digest = offers.map(parseChallenge).find((c): c is DigestChallenge => c !== null);
      if (sentCredentials && !digest?.stale) {
        throw new AuthRefusedError({ path: `RTSP ${method}`, hadCredentials: true, challenge: offers.join(' | '), body: '' });
      }
      if (!digest) throw new Error(`RTSP ${method}: no Digest offered (${offers.map((o) => o.split(' ')[0]).join(', ')}) — Basic is not sent`);
      this.challenge = digest;
      this.nc = 0;
    }
    throw new Error(`RTSP ${method}: no success after the digest handshake`);
  }

  /** Every WWW-Authenticate scheme seen (Basic/Digest, algorithm) — Д6. */
  get authScheme(): string {
    return this.challenge ? `Digest ${this.challenge.algorithm}${this.challenge.qop ? ` qop=${this.challenge.qop}` : ' (no qop)'}` : 'none';
  }
}

type ProbeResult = {
  index: number;
  lines: string[];
  video: VideoStats;
  audio: AudioStats;
  playAt: number;
  session?: RtspSession;
  sdp?: string;
  ok: boolean;
};

function controlUrl(base: string, control: string): string {
  if (/^rtsp:\/\//i.test(control)) return control;
  return `${base.replace(/\/$/, '')}/${control}`;
}

async function probeSession(index: number, channel: string, withAudio: boolean): Promise<ProbeResult> {
  const host = client.target.host;
  const url = `rtsp://${host}:554/Streaming/Channels/${channel}`;
  const result: ProbeResult = { index, lines: [], video: new VideoStats(), audio: new AudioStats(), playAt: -1, ok: false };
  const log = (line: string) => result.lines.push(line);
  const rtsp = new RtspSession(host);
  result.session = rtsp;
  try {
    await rtsp.connect();
  } catch (e) {
    log(`- connect: ${(e as Error).message}`);
    return result;
  }
  const options = await rtsp.request('OPTIONS', url);
  log(`- OPTIONS: ${options.statusLine}; Public: \`${options.headers.get('public')?.[0] ?? '-'}\``);
  const describe = await rtsp.request('DESCRIBE', url, { Accept: 'application/sdp' });
  log(`- DESCRIBE: ${describe.statusLine}; auth ${rtsp.authScheme}; Content-Base \`${(describe.headers.get('content-base')?.[0] ?? '-').replace(host, '<device>')}\``);
  if (describe.status !== 200) {
    rtsp.close();
    return result;
  }
  result.sdp = describe.body;
  const base = describe.headers.get('content-base')?.[0] ?? url;
  // Media sections: m=video / m=audio with their a=control.
  const media = describe.body
    .split(/\r?\nm=/)
    .slice(1)
    .map((s) => ({ kind: s.split(' ')[0]!, control: /a=control:(\S+)/.exec(s)?.[1] ?? '' }));
  let interleave = 0;
  for (const m of media) {
    if (m.kind !== 'video' && !(m.kind === 'audio' && withAudio)) continue;
    const setup = await rtsp.request('SETUP', controlUrl(base, m.control), {
      Transport: `RTP/AVP/TCP;unicast;interleaved=${interleave}-${interleave + 1}`,
    });
    if (!rtsp.session) rtsp.session = (setup.headers.get('session')?.[0] ?? '').split(';')[0]!;
    log(`- SETUP ${m.kind} (\`${m.control}\`): ${setup.statusLine}; Transport \`${setup.headers.get('transport')?.[0] ?? '-'}\`; Session timeout \`${/timeout=(\d+)/.exec(setup.headers.get('session')?.[0] ?? '')?.[1] ?? '-'}\``);
    if (setup.status !== 200) {
      rtsp.close();
      return result;
    }
    const track = m.kind === 'video' ? result.video : result.audio;
    rtsp.channels.set(interleave, (rtp, at) => {
      const payload = rtpPayload(rtp);
      if (payload && payload.length > 0) track.add(rtp, payload, at);
    });
    interleave += 2;
  }
  const play = await rtsp.request('PLAY', url, { Range: 'npt=0.000-' });
  result.playAt = play.at;
  log(`- PLAY: ${play.statusLine}; RTP-Info \`${(play.headers.get('rtp-info')?.[0] ?? '-').replaceAll(host, '<device>')}\``);
  result.ok = play.status === 200;
  return result;
}

function summarize(r: ProbeResult, seconds: number): string[] {
  const out = [...r.lines];
  const v = r.video;
  const span = v.frameTimestamps.length > 1 ? ((v.frameTimestamps.at(-1)! - v.frameTimestamps[0]!) >>> 0) / 90_000 : 0;
  const fps = span > 0 ? (v.frameTimestamps.length - 1) / span : 0;
  const sizes = [...v.frameSizes].sort((a, b) => a - b);
  const idrGaps = v.idrAt.slice(1).map((t, i) => round((t - v.idrAt[i]!) / 1000, 2));
  out.push(
    `- video: ${v.packets} RTP, ${v.bytes} B, lost ${v.lost}; ${v.frameTimestamps.length} frames → ${round(fps)} fps by RTP clock; ` +
      `${round((v.bytes * 8) / seconds / 1000, 0)} kbit/s; frame size median ${sizes[sizes.length >> 1] ?? 0} B, max ${sizes.at(-1) ?? 0} B`,
  );
  out.push(`- NAL types: ${[...v.nal].map(([k, n]) => `${k}×${n}`).join(', ')}; in-band SPS codec: ${[...v.spsProfiles].join(', ') || '-'}`);
  out.push(
    `- IDR: first ${v.idrAt[0] !== undefined && r.playAt >= 0 ? `${Math.round(v.idrAt[0] - r.playAt)} ms after PLAY` : 'none'}; ` +
      `${v.idrAt.length} IDR, intervals ${idrGaps.join(', ') || '-'} s`,
  );
  const a = r.audio;
  if (a.packets > 0) {
    const gaps = [...a.gaps].sort((x, y) => x - y);
    out.push(
      `- audio: PT ${[...a.payloadTypes].join(',')}, ${a.packets} RTP, ${a.bytes} B (${round(a.bytes / seconds, 0)} B/s), lost ${a.lost}; payload sizes ${[...a.sizes].map(([s, n]) => `${s}×${n}`).join(', ')}; ` +
        `RTP ts deltas ${[...a.tsDeltas].slice(0, 4).map(([d, n]) => `${d}×${n}`).join(', ')}; arrival gap median ${round(gaps[gaps.length >> 1] ?? 0)} ms, max ${round(gaps.at(-1) ?? 0)} ms; ${a.meter.summary()}`,
    );
  } else {
    out.push('- audio: no packets');
  }
  out.push(`- other interleaved packets (RTCP): ${r.session?.rtcp ?? 0}; out-of-sync bytes: ${r.session?.garbage ?? 0}; end: ${r.session?.closedBy || '-'}`);
  return out;
}

/** Latency of a plain ISAPI GET while the media flows (Д8): the queue's requests must not slow down. */
async function isapiLatency(seconds: number, signal: AbortSignal): Promise<number[]> {
  const times: number[] = [];
  const ctx = new DigestContext();
  const end = performance.now() + seconds * 1000;
  while (performance.now() < end && !signal.aborted) {
    const r = await client.request('GET', '/ISAPI/System/time', { context: ctx });
    if (r.status === 200) times.push(r.elapsedMs);
    await sleep(2000);
  }
  return times;
}

const stats = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? `n=${s.length} median ${s[s.length >> 1]} ms, max ${s.at(-1)} ms` : 'n=0';
};

export async function commandRtspProbe(): Promise<void> {
  const rec = await recorder();
  const channel = option('channel', '101');
  const seconds = Number(option('seconds', '10'));
  const count = Number(option('sessions', '1'));
  const withAudio = option('audio-track', 'on') !== 'off';
  const doorEvery = Number(option('door-every', '0'));
  rec.log(`# rtsp-probe (channel ${channel}, ${seconds} s, ${count} session(s)${doorEvery ? `, remote door open every ${doorEvery} s` : ''})`);
  rec.log('');

  const before = flag('no-baseline') ? [] : await isapiLatency(6, new AbortController().signal);
  if (before.length) rec.log(`- ISAPI GET time before RTSP: ${stats(before)}`);

  // Sessions one after another (not all at once): Д7 asks where the limit is.
  const results: ProbeResult[] = [];
  for (let i = 1; i <= count; i++) {
    const r = await probeSession(i, channel, withAudio);
    results.push(r);
    console.log(`  session ${i}: ${r.ok ? 'playing' : 'refused'}`);
    if (!r.ok) break;
  }
  if (results[0]?.sdp) {
    rec.save(`intercom/rtsp/describe-${channel}`, { text: maskSdp(results[0].sdp, client.target.host), contentType: 'text/plain' });
  }
  const abort = new AbortController();
  const latency = isapiLatency(seconds, abort.signal);
  let doors = 0;
  const doorTimer =
    doorEvery > 0 ? setInterval(() => void remoteOpenDoor(rec, `+${(doors += 1) * doorEvery}s`), doorEvery * 1000) : undefined;
  // Keep-alive below the session timeout (60 s by default) — Д8 runs for minutes.
  const keepAlive = setInterval(() => {
    for (const r of results) if (r.ok) void r.session?.request('GET_PARAMETER', `rtsp://${client.target.host}:554/Streaming/Channels/${channel}`).catch(() => undefined);
  }, 25_000);
  await sleep(seconds * 1000);
  clearInterval(keepAlive);
  clearInterval(doorTimer);
  abort.abort();
  const during = await latency;
  for (const r of results) {
    if (r.ok) {
      const down = await r.session!.request('TEARDOWN', `rtsp://${client.target.host}:554/Streaming/Channels/${channel}`).catch((e: Error) => ({ statusLine: e.message }));
      r.lines.push(`- TEARDOWN: ${down.statusLine}`);
    }
    r.session?.close();
    rec.log(`\n## Session ${r.index}\n`);
    for (const line of summarize(r, seconds)) rec.log(line);
  }
  rec.log('');
  rec.log(`- ISAPI GET time during RTSP: ${stats(during)}`);
  rec.flush(`intercom/rtsp-probe-${channel}-${count}x${seconds}s${doorEvery ? '-door' : ''}`);
}
