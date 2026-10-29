/**
 * SIP reconnaissance (step 173, Д13): can the server be the terminal's SIP
 * station, so that a number dialed on the keypad reaches it?
 *
 *   sip-probe [--seconds 240] [--answer-after N] [--hangup-after N] [--voip-first] [--room 5 --phone 5005]
 *
 * Starts a minimal SIP registrar/UAS on UDP 5060 of this machine, points the
 * terminal's SIP account (System/Network/SIP/1) at it with a generated
 * password, logs REGISTER / INVITE / CANCEL / BYE, optionally answers the call
 * (200 OK with PCMU), plays 4 beeps over RTP and hangs up. `--voip-first` puts
 * VoIP first in callPriority for the run. Both settings are restored at the end.
 *
 * Never logged: the SIP password, Authorization headers (only their
 * parameters without `response`), audio (counters and levels only).
 */
import { createHash, randomBytes } from 'node:crypto';
import { createSocket, type RemoteInfo } from 'node:dgram';
import { networkInterfaces } from 'node:os';

import { client, kind, option, recorder, sleep, status } from './recon-common';
import { beeps, maskSdp, ToneMeter } from './recon-intercom';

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

/** Answer SDP: same m-lines in the same order; audio PCMU on our port, everything else declined (port 0). */
function answerSdp(offer: string, ip: string, rtpPort: number, videoPort: number | null): string {
  const lines = ['v=0', `o=reflex 1 1 IN IP4 ${ip}`, 's=reflex', `c=IN IP4 ${ip}`, 't=0 0'];
  for (const section of offer.split(/\r?\nm=/).slice(1)) {
    const [kindName, , proto, ...fmts] = section.split(/\r?\n/)[0]!.split(' ');
    const h264 = /a=rtpmap:(\d+) H264\/90000/.exec(section)?.[1];
    if (kindName === 'audio' && fmts.includes('0')) {
      lines.push(`m=audio ${rtpPort} ${proto} 0`, 'a=rtpmap:0 PCMU/8000', 'a=sendrecv');
    } else if (kindName === 'video' && h264 && videoPort) {
      // The terminal offers its camera `sendonly` — we only receive.
      lines.push(`m=video ${videoPort} ${proto} ${h264}`, `a=rtpmap:${h264} H264/90000`, `a=fmtp:${h264} packetization-mode=1`, 'a=recvonly');
    } else {
      lines.push(`m=${kindName} 0 ${proto} ${fmts[0] ?? '0'}`);
    }
  }
  return `${lines.join('\r\n')}\r\n`;
}

type CallState = { invite: SipMessage; from: RemoteInfo; toTag: string; answered: boolean; ended: boolean; remoteRtp?: { ip: string; port: number } };

export async function commandSipProbe(): Promise<void> {
  const rec = await recorder();
  const seconds = Number(option('seconds', '240'));
  const answerAfter = Number(option('answer-after', '-1'));
  const hangupAfter = Number(option('hangup-after', '-1'));
  const ip = localAddressFor(client.target.host);
  const password = randomBytes(9).toString('base64url').slice(0, 12);
  rec.log(`# sip-probe (${seconds} s; registrar <recon-pc>:${SIP_PORT}/udp${answerAfter >= 0 ? `; answer +${answerAfter}s` : ''}${hangupAfter >= 0 ? `, BYE +${hangupAfter}s` : ''}${process.argv.includes('--voip-first') ? '; VoIP first' : ''})`);
  rec.log('');
  const started = performance.now();
  const at = () => Math.round((performance.now() - started) / 100) / 10;
  const timeline: string[] = [];
  const mark = (line: string) => {
    timeline.push(`| ${at()} | ${line.replaceAll(ip, '<recon-pc>').replaceAll(client.target.host, '<device>')} |`);
    console.log(`  +${at()}s ${line}`);
  };

  const sip = createSocket('udp4');
  const rtp = createSocket('udp4');
  await new Promise<void>((ok) => sip.bind(SIP_PORT, '0.0.0.0', ok));
  await new Promise<void>((ok) => rtp.bind(0, '0.0.0.0', ok));
  const rtpPort = rtp.address().port;
  const meter = new ToneMeter();
  let rtpIn = 0;
  const rtpSizes = new Map<number, number>();
  // --video: accept the terminal's H.264 (counters and NAL types only, nothing kept).
  const video = process.argv.includes('--video') ? createSocket('udp4') : null;
  if (video) await new Promise<void>((ok) => video.bind(0, '0.0.0.0', ok));
  const videoPort = video ? video.address().port : null;
  let videoIn = 0;
  let videoBytes = 0;
  let videoFirstAt = -1;
  const nalTypes = new Map<number, number>();
  video?.on('message', (buf) => {
    videoIn += 1;
    videoBytes += buf.length;
    if (videoFirstAt < 0) {
      videoFirstAt = at();
      mark('video RTP: first packet');
    }
    const payload = buf.subarray(12 + (buf[0]! & 0x0f) * 4);
    const type = payload[0]! & 0x1f;
    const nal = type === 28 ? payload[1]! & 0x1f : type;
    nalTypes.set(nal, (nalTypes.get(nal) ?? 0) + 1);
  });
  rtp.on('message', (buf) => {
    if (rtpIn === 0) mark(`audio RTP: first packet from terminal (${buf.length} B)`);
    rtpIn += 1;
    const payload = buf.subarray(12 + (buf[0]! & 0x0f) * 4);
    rtpSizes.set(payload.length, (rtpSizes.get(payload.length) ?? 0) + 1);
    if ((buf[1]! & 0x7f) === 0) meter.push(payload);
  });

  const nonce = randomBytes(12).toString('hex');
  const calls = new Map<string, CallState>();
  let callOverAt = -1;
  let sdpSaved = 0;
  const send = (text: string, to: RemoteInfo | { address: string; port: number }) =>
    sip.send(Buffer.from(text), to.port, to.address);
  const respond = (req: SipMessage, to: RemoteInfo, code: number, reason: string, extra: string[] = [], body = '') => {
    const toHeader = header(req, 'to') ?? '';
    const callId = header(req, 'call-id') ?? '';
    const toTag = calls.get(callId)?.toTag ?? tag();
    const lines = [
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
    ];
    send(lines.join('\r\n'), to);
  };

  const bye = (call: CallState) => {
    const contact = /<([^>]+)>/.exec(header(call.invite, 'contact') ?? '')?.[1] ?? `sip:${call.from.address}`;
    const lines = [
      `BYE ${contact} SIP/2.0`,
      `Via: SIP/2.0/UDP ${ip}:${SIP_PORT};branch=z9hG4bK${tag()};rport`,
      'Max-Forwards: 70',
      `From: ${header(call.invite, 'to')};tag=${call.toTag}`,
      `To: ${header(call.invite, 'from')}`,
      `Call-ID: ${header(call.invite, 'call-id')}`,
      'CSeq: 1 BYE',
      `Contact: <sip:${userOf(call.invite.startLine.split(" ")[1])}@${ip}:${SIP_PORT}>`,
      'Content-Length: 0',
      '',
      '',
    ];
    send(lines.join('\r\n'), call.from);
    mark('→ BYE');
    callOverAt = at();
  };

  const playBeeps = async (call: CallState) => {
    if (!call.remoteRtp) return;
    const data = beeps(4);
    const silence = new Uint8Array(160).fill(0xff);
    const ssrc = randomBytes(4).readUInt32BE();
    const t0 = performance.now();
    // Beeps, then µ-law silence until the call ends: a talk without RTP from us may time out on the terminal.
    for (let i = 0, seq = 0; !call.ended; i += 160, seq++) {
      if (i === data.length) mark('RTP: 4 beeps sent (PCMU, 20 ms packets), silence follows');
      const packet = Buffer.alloc(12 + 160);
      packet[0] = 0x80;
      packet[1] = seq === 0 ? 0x80 : 0x00;
      packet.writeUInt16BE(seq & 0xffff, 2);
      packet.writeUInt32BE(i >>> 0, 4);
      packet.writeUInt32BE(ssrc, 8);
      packet.set(i < data.length ? data.subarray(i, i + 160) : silence, 12);
      rtp.send(packet, call.remoteRtp.port, call.remoteRtp.ip);
      const wait = t0 + (seq + 1) * 20 - performance.now();
      if (wait > 0) await sleep(wait);
    }
  };

  sip.on('message', (buf, from) => {
    const m = parseSip(buf.toString('utf8'));
    if (!m) return;
    if (m.status !== null) {
      mark(`← ${m.startLine} (${header(m, 'cseq')})`);
      return;
    }
    const callId = header(m, 'call-id') ?? '';
    switch (m.method) {
      case 'REGISTER': {
        const auth = header(m, 'authorization');
        if (!auth) {
          mark(`← REGISTER ${userOf(header(m, 'to'))}, User-Agent \`${header(m, 'user-agent') ?? '-'}\`, Expires ${header(m, 'expires') ?? '-'}, Contact \`${header(m, 'contact') ?? '-'}\` → 401`);
          respond(m, from, 401, 'Unauthorized', [`WWW-Authenticate: Digest realm="${REALM}", nonce="${nonce}", algorithm=MD5, qop="auth"`]);
        } else {
          const ok = verifyDigest(auth, 'REGISTER', password, nonce);
          mark(`← REGISTER with ${describeAuthorization(auth)} → ${ok ? '200' : '403'}`);
          if (ok) respond(m, from, 200, 'OK', [`Contact: ${header(m, 'contact') ?? ''};expires=${header(m, 'expires') ?? '60'}`, `Expires: ${header(m, 'expires') ?? '60'}`]);
          else respond(m, from, 403, 'Forbidden');
        }
        return;
      }
      case 'INVITE': {
        if (calls.has(callId)) return; // retransmission
        const call: CallState = { invite: m, from, toTag: tag(), answered: false, ended: false };
        calls.set(callId, call);
        mark(`← INVITE ${m.startLine.split(' ')[1]} — dialed «${userOf(m.startLine.split(' ')[1])}», To \`${header(m, 'to')}\`, From \`${header(m, 'from')}\`, auth ${describeAuthorization(header(m, 'authorization'))}`);
        sdpSaved += 1;
        rec.save(`intercom/sip/invite-sdp-${sdpSaved}`, { text: maskSdp(m.body, client.target.host), contentType: 'text/plain' });
        const media = m.body.split(/\r?\n/).filter((l) => /^(m=|a=rtpmap|a=fmtp|a=sendrecv|a=recvonly|a=sendonly)/.test(l));
        mark(`INVITE SDP: ${media.join(' · ')}`);
        const audio = /m=audio (\d+)/.exec(m.body);
        const cAddr = /c=IN IP4 (\S+)/.exec(m.body)?.[1];
        if (audio && cAddr) call.remoteRtp = { ip: cAddr, port: Number(audio[1]) };
        respond(m, from, 100, 'Trying');
        respond(m, from, 180, 'Ringing', [`Contact: <sip:${userOf(m.startLine.split(" ")[1])}@${ip}:${SIP_PORT}>`]);
        mark('→ 100 Trying, 180 Ringing');
        if (answerAfter >= 0) {
          setTimeout(() => {
            if (call.ended) return;
            call.answered = true;
            respond(m, from, 200, 'OK', [`Contact: <sip:${userOf(m.startLine.split(" ")[1])}@${ip}:${SIP_PORT}>`], answerSdp(m.body, ip, rtpPort, videoPort));
            mark('→ 200 OK (PCMU answer)');
          }, answerAfter * 1000);
        }
        if (hangupAfter >= 0) {
          setTimeout(() => {
            if (call.ended || !call.answered) return;
            call.ended = true;
            bye(call);
          }, hangupAfter * 1000);
        }
        return;
      }
      case 'ACK': {
        mark('← ACK');
        const call = calls.get(callId);
        if (call?.answered) void playBeeps(call);
        return;
      }
      case 'CANCEL': {
        mark('← CANCEL → 200, 487');
        callOverAt = at();
        respond(m, from, 200, 'OK');
        const call = calls.get(callId);
        if (call) {
          call.ended = true;
          respond(call.invite, call.from, 487, 'Request Terminated');
        }
        return;
      }
      case 'BYE': {
        mark('← BYE → 200');
        callOverAt = at();
        respond(m, from, 200, 'OK');
        const call = calls.get(callId);
        if (call) call.ended = true;
        return;
      }
      default:
        mark(`← ${m.method} → 200`);
        respond(m, from, 200, 'OK');
    }
  });

  // --room 5 --phone 5005: a temporary phone book record «room → SIP number», deleted in `finally`.
  const room = option('room', '');
  const phone = option('phone', '');
  let addedId: string | number | null = null;
  const searchPhoneBook = () =>
    client.request('POST', '/ISAPI/VideoIntercom/PhoneNumberRecords/phoneSearch?format=json', {
      contentType: 'application/json',
      body: JSON.stringify({ PhoneSearchDescription: { searchID: `recon${Date.now()}`, maxResults: 30, searchResultPosition: 0 } }),
    });

  // Terminal settings for the run, restored in `finally`.
  const originalSip = await client.request('GET', '/ISAPI/System/Network/SIP/1');
  const originalPriority = process.argv.includes('--voip-first')
    ? await client.request('GET', '/ISAPI/VideoIntercom/callPriority?format=json')
    : null;
  try {
    const put = await client.request('PUT', '/ISAPI/System/Network/SIP/1', {
      contentType: 'application/xml',
      body: `<?xml version="1.0" encoding="UTF-8"?><SIPServer version="2.0" ${ISAPI_NS}><id>1</id><Standard><enabled>true</enabled><registrar>${ip}</registrar><registrarPort>${SIP_PORT}</registrarPort><proxy>${ip}</proxy><proxyPort>${SIP_PORT}</proxyPort><userName>${ACCOUNT}</userName><displayName>recon</displayName><authID>${ACCOUNT}</authID><password>${password}</password><expires>60</expires></Standard></SIPServer>`,
    });
    rec.log(`- SIP/1 → recon PC, account ${ACCOUNT}: ${kind(put)} ${status(put)}`);
    if (originalPriority) {
      const body = JSON.parse(originalPriority.text) as { CallPriority: { Priorities: Array<{ targets: { unitType: string[] }; priority: number; timeout: number }> } };
      const voipFirst = body.CallPriority.Priorities.map((p) => ({
        ...p,
        targets: { unitType: p.priority === 0 ? ['VoIP'] : p.priority === 1 ? ['platform', 'indoor'] : p.targets.unitType },
      }));
      const r = await client.request('PUT', '/ISAPI/VideoIntercom/callPriority?format=json', {
        contentType: 'application/json',
        body: JSON.stringify({ CallPriority: { Priorities: voipFirst } }),
      });
      rec.log(`- callPriority VoIP first: ${kind(r)} ${status(r)}`);
    }
    if (room) {
      const before = await searchPhoneBook();
      rec.save('intercom/sip/phoneSearch-before', before);
      rec.log(`- phone book before: ${kind(before)} ${status(before)}, totalMatches ${/"totalMatches"\s*:\s*(\d+)/.exec(before.text)?.[1] ?? '?'}`);
      const add = await client.request('POST', '/ISAPI/VideoIntercom/PhoneNumberRecords?format=json', {
        contentType: 'application/json',
        body: JSON.stringify({ PhoneNumberRecord: { roomNo: room, PhoneNumbers: [{ phoneNumber: phone }] } }),
      });
      rec.save('intercom/sip/phoneNumberRecords-add', add);
      const after = await searchPhoneBook();
      rec.save('intercom/sip/phoneSearch-after', after);
      const records = (JSON.parse(after.text) as { PhoneSearchResult?: { PhoneNumberRecords?: Array<{ id?: string | number; roomNo?: string }> } })
        .PhoneSearchResult?.PhoneNumberRecords ?? [];
      addedId = records.find((r) => String(r.roomNo) === room)?.id ?? null;
      rec.log(`- phone book: room ${room} → ${phone}: ${kind(add)} ${status(add)}; record id ${addedId ?? 'not found'}`);
    }
    console.log('>>> waiting for REGISTER, then dial a number on the terminal');
    let registeredLogged = false;
    // Ends 10 s after the first call is over — no need to wait for the whole window.
    while (at() < seconds && (callOverAt < 0 || at() - callOverAt < 10)) {
      await sleep(2000);
      if (!registeredLogged && at() > 6) {
        const st = await client.request('GET', '/ISAPI/System/Network/SIP/1');
        const reg = /<registerStatus>([^<]*)/.exec(st.text)?.[1];
        if (reg === 'true') {
          mark('terminal: registerStatus true');
          registeredLogged = true;
        }
      }
    }
  } finally {
    if (addedId !== null) {
      const del = await client.request('DELETE', `/ISAPI/VideoIntercom/PhoneNumberRecords/${addedId}?format=json`);
      rec.log(`- phone book record ${addedId} deleted: ${kind(del)} ${status(del)}`);
    }
    const back = await client.request('PUT', '/ISAPI/System/Network/SIP/1', { contentType: 'application/xml', body: originalSip.text });
    rec.log(`- SIP/1 restored: ${kind(back)} ${status(back)}`);
    if (originalPriority) {
      const r = await client.request('PUT', '/ISAPI/VideoIntercom/callPriority?format=json', {
        contentType: 'application/json',
        body: originalPriority.text,
      });
      rec.log(`- callPriority restored: ${kind(r)} ${status(r)}`);
    }
    sip.close();
    video?.close();
    rtp.close();
  }
  if (video) rec.log(`- video RTP from terminal: ${videoIn} packets, ${videoBytes} B, NAL types ${[...nalTypes].map(([t, n]) => `${t}×${n}`).join(', ') || '-'}`);
  rec.log(`- RTP from terminal: ${rtpIn} packets, payload sizes ${[...rtpSizes].map(([s, n]) => `${s}×${n}`).join(', ') || '-'}; ${meter.summary()}`);
  rec.log('');
  rec.log('| t, s | what |');
  rec.log('|---|---|');
  for (const line of timeline) rec.log(line);
  rec.flush('intercom/sip-probe');
}

