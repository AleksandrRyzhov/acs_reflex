import { randomBytes } from 'node:crypto';
import { createSocket, type Socket } from 'node:dgram';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { linearToUlaw } from '../modules/intercom/media/g711';
import { encodeRtp, parseRtp } from '../modules/intercom/media/rtp';
import { syntheticH264Payloads } from './fake-rtsp-server';
import { SIP_REALM, sipDigestResponse } from '../modules/intercom/sip/sip-digest';
import {
  buildSipRequest,
  buildSipResponse,
  headerValue,
  parseSip,
  type SipMessage,
  type SipPeer,
} from '../modules/intercom/sip/sip-message';

const SAMPLE_SDP = fileURLToPath(
  new URL('../../../../docs/iflow/recon/F-KD-3323PMC-V4.48.40/intercom/sip/invite-sdp-room.txt', import.meta.url),
);

/** SDP предложения из образца разведки 210, с адресом этого фейка. */
export function fakeSipOffer(username: string, address: string): string {
  return readFileSync(SAMPLE_SDP, 'utf8')
    .replaceAll('<user>', username)
    .replaceAll('<session>', '1')
    .replaceAll('<version>', '1')
    .replaceAll('<device>', address)
    .replace(/\r?\n/g, '\r\n')
    .replace(/(?<!\r\n)$/, '\r\n');
}

export interface FakeSipCall {
  readonly responses: SipMessage[];
  /** Повторить тот же INVITE ещё раз (ретрансмиссия). */
  readonly repeatInvite: boolean;
  /** Последние нагрузки RTP, которые сервер прислал на звук. */
  readonly rtpPayloads: Uint8Array[];
  readonly rtpCount: number;
  /** Метка кадра видео → момент отправки маркера. */
  readonly sentFrames: ReadonlyMap<number, number>;
  /** Перестать слать RTP, диалог SIP не трогать. */
  stopRtp(): void;
  cancel(): Promise<void>;
  bye(): Promise<void>;
  waitFor(status: number, timeoutMs?: number): Promise<void>;
}

export interface FakeSipTerminal {
  readonly port: number;
  register(expires?: number): Promise<number | null>;
  dial(number: string, options?: { sdp?: string; ack?: boolean; repeatInvite?: boolean }): Promise<FakeSipCall>;
  /** Сырые датаграммы, сколько ответов уже пришло. */
  received(): number;
  byes(): number;
  sendDatagram(payload: Buffer): void;
  close(): Promise<void>;
}

/**
 * Фейковый SIP-терминал на порту 0 (шаг 213). `register`, `dial` с автоматическим
 * ACK, `cancel`, `bye`. `ack: false` — не слать ACK. `repeatInvite` — повторить INVITE.
 */
export async function startFakeSipTerminal(options: {
  station: SipPeer;
  username: string;
  password: string;
  respondToBye?: boolean;
  /** Свой адрес. Станция узнаёт терминал по адресу устройства, поэтому второй терминал — другой loopback. */
  localAddress?: string;
  /** Байт тела IDR. По умолчанию 3000; замер шага 216 — 5000. */
  rtpFrameBytes?: number;
  /** IDR раз в столько кадров. По умолчанию 10. */
  rtpGopLength?: number;
}): Promise<FakeSipTerminal> {
  const respondToBye = options.respondToBye !== false;
  const localAddress = options.localAddress ?? '127.0.0.1';
  const socket = createSocket('udp4');
  await new Promise<void>((resolve, reject) => {
    socket.once('error', reject);
    socket.bind(0, localAddress, () => {
      socket.off('error', reject);
      resolve();
    });
  });
  const port = socket.address().port;
  const audioRtp = createSocket('udp4');
  const videoRtp = createSocket('udp4');
  audioRtp.on('error', () => undefined);
  videoRtp.on('error', () => undefined);
  await bindSocket(audioRtp, 0, localAddress);
  await bindSocket(videoRtp, 0, localAddress);
  const audioRtpPort = audioRtp.address().port;
  const videoRtpPort = videoRtp.address().port;
  const frameBytes = options.rtpFrameBytes ?? 3000;
  const gopLength = options.rtpGopLength ?? 10;
  const idrBody = noise(frameBytes);
  const pFrameBody = noise(Math.min(frameBytes, 600));
  const tone = pcmuTone();
  let mediaTimer: ReturnType<typeof setInterval> | null = null;
  const fromTag = randomBytes(4).toString('hex');
  let cseq = 1;
  let received = 0;
  let byes = 0;
  const calls = new Map<string, { responses: SipMessage[]; ack: boolean; raw: string; to: string; leg: RtpLeg }>();
  let activeLeg: RtpLeg | null = null;

  audioRtp.on('message', (msg) => {
    const leg = activeLeg;
    if (!leg) return;
    const rtp = parseRtp(msg);
    if (!rtp) return;
    leg.count += 1;
    if (leg.payloads.length >= 80) leg.payloads.shift();
    leg.payloads.push(new Uint8Array(rtp.payload));
  });

  const stopMedia = (): void => {
    activeLeg = null;
    if (mediaTimer) clearInterval(mediaTimer);
    mediaTimer = null;
  };

  const startMedia = (leg: RtpLeg, body: string): void => {
    if (leg.started) return;
    const target = answerTarget(body);
    if (!target) return;
    leg.started = true;
    stopMedia();
    activeLeg = leg;
    let frame = 0;
    let tick = 0;
    let audioSeq = 0;
    let videoSeq = 0;
    let audioTs = 0;
    mediaTimer = setInterval(() => {
      if (activeLeg !== leg) return;
      try {
        audioRtp.send(
          encodeRtp({
            marker: audioSeq === 0,
            payloadType: 0,
            sequence: audioSeq,
            timestamp: audioTs,
            ssrc: 0x1111_1111,
            payload: tone,
          }),
          target.audio,
          target.ip,
        );
      } catch {
        return;
      }
      audioSeq = (audioSeq + 1) & 0xffff;
      audioTs = (audioTs + 160) >>> 0;
      if (tick % 2 === 0 && target.video !== null) {
        const timestamp = frame * 3600;
        const payloads = syntheticH264Payloads(frame, gopLength, idrBody, pFrameBody);
        payloads.forEach((payload, index) => {
          const marker = index === payloads.length - 1;
          try {
            videoRtp.send(
              encodeRtp({
                marker,
                payloadType: target.videoPt,
                sequence: videoSeq,
                timestamp,
                ssrc: 0x2222_2222,
                payload,
              }),
              target.video!,
              target.ip,
            );
          } catch {
            // сокет уже закрыт
          }
          videoSeq = (videoSeq + 1) & 0xffff;
          if (marker) leg.sentAt.set(timestamp, performance.now());
        });
        frame += 1;
      }
      tick += 1;
    }, 20);
    mediaTimer.unref?.();
  };

  const send = (text: string): void => {
    socket.send(Buffer.from(text, 'latin1'), options.station.port, options.station.address);
  };

  socket.on('message', (payload) => {
    received += 1;
    const message = parseSip(payload.toString('latin1'));
    if (!message) return;
    if (message.method === 'BYE') {
      byes += 1;
      if (respondToBye) {
        send(buildSipResponse({ request: message, code: 200, toTag: null, peer: { address: localAddress, port } }));
      }
    }
    const callId = headerValue(message, 'call-id') ?? '';
    const call = calls.get(callId);
    if (message.status !== null && call) {
      call.responses.push(message);
      if (headerValue(message, 'to')?.includes('tag=')) call.to = headerValue(message, 'to') ?? call.to;
      const cseqHeader = headerValue(message, 'cseq') ?? '';
      if (message.status === 200 && cseqHeader.endsWith('INVITE')) startMedia(call.leg, message.body);
      if (call.ack && cseqHeader.endsWith('INVITE') && message.status >= 200) {
        const invite = parseSip(call.raw);
        const number = invite ? Number(headerValue(invite, 'cseq')?.split(' ')[0]) : 1;
        send(
          buildSipRequest({
            method: 'ACK',
            uri: invite?.requestUri ?? `sip:${options.station.address}`,
            via: `SIP/2.0/UDP ${localAddress}:${port};branch=z9hG4bK${randomBytes(6).toString('hex')};rport`,
            from: headerValue(message, 'from') ?? '',
            to: headerValue(message, 'to') ?? '',
            callId,
            cseq: number,
          }),
        );
        call.ack = false;
      }
    }
  });

  const request = (method: string, uri: string, callId: string, extra: Array<[string, string]> = [], body = ''): string => {
    const text = buildSipRequest({
      method,
      uri,
      via: `SIP/2.0/UDP ${localAddress}:${port};branch=z9hG4bK${randomBytes(6).toString('hex')};rport`,
      from: `<sip:${options.username}@${localAddress}>;tag=${fromTag}`,
      to: method === 'REGISTER' ? `<sip:${options.username}@${options.station.address}>` : `<sip:${uri.split(':')[1]?.split('@')[0] ?? uri}@${options.station.address}>`,
      callId,
      cseq: cseq++,
      extra,
      body,
    });
    send(text);
    return text;
  };

  async function waitStatus(callId: string, timeoutMs: number): Promise<SipMessage | null> {
    const deadline = Date.now() + timeoutMs;
    const seen = new Set<SipMessage>();
    while (Date.now() < deadline) {
      // Ответы REGISTER кладём в общий список через call-id регистрации.
      const bag = calls.get(callId);
      const found = bag?.responses.find((message) => !seen.has(message) && message.status !== null);
      if (found) return found;
      await Bun.sleep(10);
    }
    return calls.get(callId)?.responses.find((message) => message.status !== null) ?? null;
  }

  return {
    port,
    received: () => received,
    byes: () => byes,
    sendDatagram(payload: Buffer): void {
      socket.send(payload, options.station.port, options.station.address);
    },
    async register(expires = 900): Promise<number | null> {
      const callId = randomBytes(8).toString('hex');
      calls.set(callId, { responses: [], ack: false, raw: '', to: '', leg: emptyLeg() });
      const uri = `sip:${options.station.address}`;
      const contact = `<sip:${options.username}@${localAddress}:${port}>`;
      request('REGISTER', uri, callId, [
        ['Contact', contact],
        ['Expires', String(expires)],
      ]);
      const challenge = await waitStatus(callId, 1000);
      if (!challenge || challenge.status !== 401) return challenge?.status ?? null;
      const nonce = /nonce="([^"]+)"/.exec(headerValue(challenge, 'www-authenticate') ?? '')?.[1];
      if (!nonce) return challenge.status;
      const cnonce = randomBytes(4).toString('hex');
      const response = sipDigestResponse({
        username: options.username,
        password: options.password,
        realm: SIP_REALM,
        nonce,
        method: 'REGISTER',
        uri,
        nc: '00000001',
        cnonce,
      });
      const authorization =
        `Digest username="${options.username}", realm="${SIP_REALM}", nonce="${nonce}", uri="${uri}", ` +
        `response="${response}", algorithm=MD5, cnonce="${cnonce}", nc=00000001, qop=auth`;
      request('REGISTER', uri, callId, [
        ['Contact', contact],
        ['Expires', String(expires)],
        ['Authorization', authorization],
      ]);
      const deadline = Date.now() + 1000;
      while (Date.now() < deadline) {
        const final = calls.get(callId)?.responses.find((message) => message.status === 200 || message.status === 403);
        if (final?.status) return final.status;
        await Bun.sleep(10);
      }
      return null;
    },
    async dial(number, dialOptions = {}): Promise<FakeSipCall> {
      const callId = randomBytes(8).toString('hex');
      const uri = `sip:${number}@${options.station.address}`;
      const sdp = dialOptions.sdp ?? withOfferPorts(fakeSipOffer(options.username, localAddress), audioRtpPort, videoRtpPort);
      const ack = dialOptions.ack !== false;
      const leg = emptyLeg();
      const bag = { responses: [] as SipMessage[], ack, raw: '', to: '', leg };
      calls.set(callId, bag);
      const raw = buildSipRequest({
        method: 'INVITE',
        uri,
        via: `SIP/2.0/UDP ${localAddress}:${port};branch=z9hG4bK${randomBytes(6).toString('hex')};rport`,
        from: `<sip:${options.username}@${localAddress}>;tag=${fromTag}`,
        to: `<sip:${number}@${options.station.address}>`,
        callId,
        cseq: cseq++,
        extra: [
          ['Contact', `<sip:${options.username}@${localAddress}:${port}>`],
          ['Content-Type', 'application/sdp'],
        ],
        body: sdp,
      });
      bag.raw = raw;
      send(raw);
      if (dialOptions.repeatInvite) setTimeout(() => send(raw), 30);
      const call: FakeSipCall = {
        responses: bag.responses,
        repeatInvite: dialOptions.repeatInvite === true,
        get rtpPayloads() {
          return leg.payloads;
        },
        get rtpCount() {
          return leg.count;
        },
        sentFrames: leg.sentAt,
        stopRtp() {
          leg.started = true;
          if (activeLeg === leg) stopMedia();
        },
        async waitFor(status: number, timeoutMs = 1000): Promise<void> {
          const deadline = Date.now() + timeoutMs;
          while (!bag.responses.some((message) => message.status === status)) {
            if (Date.now() > deadline) throw new Error(`no SIP ${status}`);
            await Bun.sleep(10);
          }
        },
        async cancel(): Promise<void> {
          const invite = parseSip(bag.raw);
          if (!invite) return;
          send(
            buildSipRequest({
              method: 'CANCEL',
              uri,
              via: headerValue(invite, 'via') ?? '',
              from: headerValue(invite, 'from') ?? '',
              to: headerValue(invite, 'to') ?? '',
              callId,
              cseq: Number(headerValue(invite, 'cseq')?.split(' ')[0] ?? 1),
            }),
          );
        },
        async bye(): Promise<void> {
          send(
            buildSipRequest({
              method: 'BYE',
              uri: `sip:${options.station.address}:${options.station.port}`,
              via: `SIP/2.0/UDP ${localAddress}:${port};branch=z9hG4bK${randomBytes(6).toString('hex')};rport`,
              from: `<sip:${options.username}@${localAddress}>;tag=${fromTag}`,
              to: bag.to || `<sip:${number}@${options.station.address}>`,
              callId,
              cseq: cseq++,
            }),
          );
        },
      };
      return call;
    },
    async close(): Promise<void> {
      stopMedia();
      await closeSocket(socket);
      await closeSocket(audioRtp);
      await closeSocket(videoRtp);
    },
  };
}

interface RtpLeg {
  payloads: Uint8Array[];
  count: number;
  sentAt: Map<number, number>;
  started: boolean;
}

function emptyLeg(): RtpLeg {
  return { payloads: [], count: 0, sentAt: new Map(), started: false };
}

function withOfferPorts(sdp: string, audioPort: number, videoPort: number): string {
  let audio = false;
  let video = false;
  return sdp.replace(/^m=(audio|video) \d+/gm, (match, kind: string) => {
    if (kind === 'audio' && !audio) {
      audio = true;
      return `m=audio ${audioPort}`;
    }
    if (kind === 'video' && !video) {
      video = true;
      return `m=video ${videoPort}`;
    }
    return match;
  });
}

function answerTarget(sdp: string): { ip: string; audio: number; video: number | null; videoPt: number } | null {
  const ip = /^c=IN IP4 (\S+)/m.exec(sdp)?.[1];
  const audio = /^m=audio (\d+)/m.exec(sdp);
  if (!ip || !audio) return null;
  const audioPort = Number(audio[1]);
  if (!audioPort) return null;
  const video = /^m=video (\d+)/m.exec(sdp);
  const videoPort = video ? Number(video[1]) : 0;
  const videoPt = Number(/^m=video \d+ RTP\/AVP (\d+)/m.exec(sdp)?.[1] ?? 96);
  return { ip, audio: audioPort, video: videoPort > 0 ? videoPort : null, videoPt };
}

function pcmuTone(): Uint8Array {
  const payload = new Uint8Array(160);
  for (let index = 0; index < payload.length; index++) {
    payload[index] = linearToUlaw(Math.round(Math.sin((((index % 8) * Math.PI) / 4)) * 8_000));
  }
  return payload;
}

function noise(size: number): Uint8Array {
  const bytes = randomBytes(size);
  for (let index = 0; index < bytes.length; index++) if (bytes[index] === 0) bytes[index] = 1;
  return bytes;
}

function bindSocket(socket: Socket, port: number, host: string): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.once('error', reject);
    socket.bind(port, host, () => {
      socket.off('error', reject);
      resolve();
    });
  });
}

function closeSocket(socket: Socket): Promise<void> {
  return new Promise((resolve) => socket.close(() => resolve()));
}
