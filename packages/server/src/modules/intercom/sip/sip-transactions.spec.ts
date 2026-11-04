import { describe, expect, it } from 'bun:test';
import { ManualSipClock } from './sip-clock';
import { parseSip, type SipMessage, type SipPeer } from './sip-message';
import { SipTransactions, type InviteTransaction } from './sip-transactions';

const peer: SipPeer = { address: '10.0.0.5', port: 5060 };

function rawInvite(branch = 'z9hG4bK1'): string {
  return [
    'INVITE sip:5@10.0.0.1 SIP/2.0',
    `Via: SIP/2.0/UDP 10.0.0.5:5060;branch=${branch};rport`,
    'From: <sip:1001@10.0.0.5>;tag=from',
    'To: <sip:5@10.0.0.1>',
    'Call-ID: call-1',
    'CSeq: 1 INVITE',
    'Contact: <sip:1001@10.0.0.5:5060>',
    'Content-Length: 0',
    '',
    '',
  ].join('\r\n');
}

function parsed(raw: string): SipMessage {
  const message = parseSip(raw);
  if (!message) throw new Error('bad fixture');
  return message;
}

function layerOf(onInvite?: (tx: InviteTransaction) => void) {
  const clock = new ManualSipClock();
  const sent: string[] = [];
  const events: string[] = [];
  let requests = 0;
  const layer = new SipTransactions(clock, (message) => sent.push(message), {
    invite(_message, _from, tx) {
      events.push('invite');
      tx.onAck(() => events.push('ack'));
      tx.onCancel(() => events.push('cancel'));
      tx.onTimeout(() => events.push('timeout'));
      onInvite?.(tx);
    },
    request(_message, _from, tx) {
      requests += 1;
      tx.respond(200);
    },
  });
  return {
    clock,
    sent,
    events,
    layer,
    requests: () => requests,
  };
}

describe('серверные транзакции SIP', () => {
  it('повторы 2xx до ACK', () => {
    const { clock, sent, events, layer } = layerOf((tx) => tx.respond(200));
    layer.handle(parsed(rawInvite()), peer);
    const afterAnswer = sent.length;
    expect(sent[0]).toContain('100 Trying');
    expect(sent.at(-1)).toContain('200 OK');
    clock.advance(500);
    clock.advance(1000);
    clock.advance(2000);
    expect(sent.length).toBe(afterAnswer + 3);
    expect(sent.at(-1)).toContain('200 OK');
    layer.handle(parsed(rawInvite('z9hG4bKack').replace('INVITE sip:', 'ACK sip:').replace('CSeq: 1 INVITE', 'CSeq: 1 ACK')), peer);
    clock.advance(8000);
    expect(sent.length).toBe(afterAnswer + 3);
    expect(events).toContain('ack');
    layer.dispose();
  });

  it('таймер H', () => {
    const { clock, sent, events, layer } = layerOf((tx) => tx.respond(200));
    layer.handle(parsed(rawInvite()), peer);
    clock.advance(32_000);
    expect(events).toContain('timeout');
    const stopped = sent.length;
    clock.advance(10_000);
    expect(sent.length).toBe(stopped);
    layer.dispose();
  });

  it('повтор INVITE → тот же ответ', () => {
    const { sent, events, layer } = layerOf((tx) => tx.respond(180));
    const invite = parsed(rawInvite());
    layer.handle(invite, peer);
    const last = sent.at(-1);
    expect(last).toContain('180 Ringing');
    layer.handle(invite, peer);
    expect(sent.at(-1)).toBe(last);
    expect(events.filter((event) => event === 'invite')).toHaveLength(1);
    layer.dispose();
  });

  it('CANCEL → 487', () => {
    const { sent, events, layer } = layerOf();
    layer.handle(parsed(rawInvite()), peer);
    const cancel = rawInvite().replace('INVITE sip:', 'CANCEL sip:').replace('CSeq: 1 INVITE', 'CSeq: 1 CANCEL');
    layer.handle(parsed(cancel), peer);
    expect(sent.some((message) => message.startsWith('SIP/2.0 200'))).toBe(true);
    expect(sent.some((message) => message.startsWith('SIP/2.0 487'))).toBe(true);
    expect(events).toContain('cancel');
    layer.dispose();
  });

  it('BYE клиентский: повтор по E, конец по F', () => {
    const { clock, sent, layer } = layerOf();
    layer.sendBye({
      uri: 'sip:1001@10.0.0.5:5060',
      from: '<sip:5@10.0.0.1>;tag=local',
      to: '<sip:1001@10.0.0.5>;tag=from',
      callId: 'call-1',
      peer,
      host: '10.0.0.1',
      port: 5060,
    });
    expect(sent).toHaveLength(1);
    clock.advance(500);
    expect(sent).toHaveLength(2);
    const via = sent[0]!.split('\r\n').find((line) => line.startsWith('Via: '))!;
    layer.handle(
      parsed(
        ['SIP/2.0 200 OK', via, 'From: <sip:5@10.0.0.1>;tag=local', 'To: <sip:1001@10.0.0.5>;tag=from', 'Call-ID: call-1', 'CSeq: 1 BYE', 'Content-Length: 0', '', ''].join('\r\n'),
      ),
      peer,
    );
    clock.advance(10_000);
    expect(sent).toHaveLength(2);

    layer.sendBye({
      uri: 'sip:1001@10.0.0.5:5060',
      from: '<sip:5@10.0.0.1>;tag=local',
      to: '<sip:1001@10.0.0.5>;tag=from',
      callId: 'call-2',
      peer,
      host: '10.0.0.1',
      port: 5060,
    });
    const beforeF = sent.length;
    clock.advance(32_000);
    const atF = sent.length;
    clock.advance(10_000);
    expect(sent.length).toBe(atF);
    expect(atF).toBeGreaterThan(beforeF);
    layer.dispose();
  });

  it('повтор не-INVITE — тот же ответ, таймер J забывает транзакцию', () => {
    const { clock, sent, layer, requests } = layerOf();
    const register = parsed(
      [
        'REGISTER sip:10.0.0.1 SIP/2.0',
        'Via: SIP/2.0/UDP 10.0.0.5:5060;branch=z9hG4bKr;rport',
        'From: <sip:1001@10.0.0.5>;tag=from',
        'To: <sip:1001@10.0.0.1>',
        'Call-ID: reg-1',
        'CSeq: 1 REGISTER',
        'Content-Length: 0',
        '',
        '',
      ].join('\r\n'),
    );
    layer.handle(register, peer);
    layer.handle(register, peer);
    expect(requests()).toBe(1);
    expect(sent[1]).toBe(sent[0]);
    clock.advance(32_000);
    layer.handle(register, peer);
    expect(requests()).toBe(2);
    layer.dispose();
  });
});
