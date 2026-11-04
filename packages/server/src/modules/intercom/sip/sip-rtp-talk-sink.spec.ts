import { describe, expect, it } from 'bun:test';
import { parseRtp } from '../media/rtp';
import { SIP_RTP_PACKET_BYTES, SipRtpTalkSink } from './sip-rtp-talk-sink';

describe('sip-rtp-talk-sink', () => {
  it('пакетизация: 160 байт, marker только на первом, seq и метка шагом 160', () => {
    const sent: Uint8Array[] = [];
    const sink = new SipRtpTalkSink((packet) => sent.push(packet), {
      payloadType: 0,
      codec: 'PCMU',
      prebufferBytes: 320,
      maxQueuedBytes: 1600,
    });
    sink.tick();
    sink.tick();
    const first = parseRtp(sent[0]!)!;
    const second = parseRtp(sent[1]!)!;
    expect(first.payload).toHaveLength(SIP_RTP_PACKET_BYTES);
    expect(first.marker).toBe(true);
    expect(second.marker).toBe(false);
    expect(second.sequence).toBe((first.sequence + 1) & 0xffff);
    expect(second.timestamp).toBe((first.timestamp + 160) >>> 0);
    expect(first.ssrc).toBe(second.ssrc);
    expect([...first.payload].every((byte) => byte === 0xff)).toBe(true);
    sink.close();
    sink.close();
    sink.tick();
    expect(sent).toHaveLength(2);
  });

  it('запас: до 300 мс на провод уходит тишина, голос не тратится', () => {
    const sent: Uint8Array[] = [];
    const sink = new SipRtpTalkSink((packet) => sent.push(packet), {
      payloadType: 0,
      codec: 'PCMU',
      prebufferBytes: 320,
      maxQueuedBytes: 1600,
    });
    const voice = new Uint8Array(320).fill(0x5a);
    sink.write(voice);
    expect(sink.queuedBytes).toBe(320);
    sink.tick();
    expect(sink.queuedBytes).toBe(160);
    expect([...parseRtp(sent[0]!)!.payload]).toEqual(Array<number>(160).fill(0x5a));
    sink.write(new Uint8Array(0));
    sink.tick();
    expect(sink.queuedBytes).toBe(0);
    sink.tick();
    expect([...parseRtp(sent[2]!)!.payload].every((byte) => byte === 0xff)).toBe(true);
    sink.close();
  });

  it('тишина, пока запас не набран; PCMA — не µ-law 0xFF', () => {
    const sent: Uint8Array[] = [];
    const sink = new SipRtpTalkSink((packet) => sent.push(packet), {
      payloadType: 8,
      codec: 'PCMA',
      prebufferBytes: 320,
      maxQueuedBytes: 480,
    });
    sink.write(new Uint8Array(160).fill(0x5a));
    sink.tick();
    expect(sink.queuedBytes).toBe(160);
    const silent = parseRtp(sent[0]!)!;
    expect(silent.payloadType).toBe(8);
    expect(silent.payload[0]).not.toBe(0xff);
    sink.write(new Uint8Array(200).fill(0x5a));
    sink.write(new Uint8Array(200).fill(0x5a));
    sink.write(new Uint8Array(200).fill(0x11));
    expect(sink.queuedBytes).toBe(400);
    sink.close();
  });
});
