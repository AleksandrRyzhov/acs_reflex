import { randomBytes } from 'node:crypto';
import { createSocket, type Socket } from 'node:dgram';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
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
  const fromTag = randomBytes(4).toString('hex');
  let cseq = 1;
  let received = 0;
  let byes = 0;
  const calls = new Map<string, { responses: SipMessage[]; ack: boolean; raw: string; to: string }>();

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
      calls.set(callId, { responses: [], ack: false, raw: '', to: '' });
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
      const sdp = dialOptions.sdp ?? fakeSipOffer(options.username, localAddress);
      const ack = dialOptions.ack !== false;
      const bag = { responses: [] as SipMessage[], ack, raw: '', to: '' };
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
      await closeSocket(socket);
    },
  };
}

function closeSocket(socket: Socket): Promise<void> {
  return new Promise((resolve) => socket.close(() => resolve()));
}
