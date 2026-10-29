import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseSdp, resolveControlUrl, spropParameterSets } from './sdp';

/** SDP терминала из разведки 173 (Д6) — адрес и владелец замаскированы, остальное как пришло. */
const RECON_SDP = readFileSync(
  join(import.meta.dir, '../../../../../../docs/iflow/recon/F-KD-3323PMC-V4.48.40/intercom/rtsp/describe-101.txt'),
  'utf8',
);

describe('parseSdp', () => {
  it('SDP терминала: видео H.264 PT 96 и звук PCMU PT 0, управление trackID, у сессии «*»', () => {
    const sdp = parseSdp(RECON_SDP);
    expect(sdp.control).toBe('*');
    expect(sdp.tracks.map(({ media, payloadType, encoding, clockRate, control }) => ({ media, payloadType, encoding, clockRate, control }))).toEqual([
      { media: 'video', payloadType: 96, encoding: 'H264', clockRate: 90000, control: 'trackID=1' },
      { media: 'audio', payloadType: 0, encoding: 'PCMU', clockRate: 8000, control: 'trackID=2' },
    ]);
    // Заявленное терминалом — неправда (поток FU-A, SPS avc1.420032), но разбирается как есть.
    expect(sdp.tracks[0]!.fmtp.get('packetization-mode')).toBe('0');
    expect(sdp.tracks[0]!.fmtp.get('profile-level-id')).toBe('4D0014');
    expect(spropParameterSets(sdp.tracks[0]!)).toEqual([]);
  });

  it('sprop-parameter-sets — SPS и PPS; чужие rtpmap/fmtp и строки без значения пропускаются', () => {
    const sdp = parseSdp(
      [
        'v=0',
        'a=recvonly',
        'm=video 0 RTP/AVP 97 96',
        'a=rtpmap:96 H264/90000',
        'a=rtpmap:97 H265/90000',
        'a=fmtp:96 packetization-mode=1',
        'a=fmtp:97 Sprop-Parameter-Sets=Z00AH/QCgC3I,aO48gA==,; profile-level-id=4d001f; broken',
        'a=control:rtsp://camera/stream/video',
        'm=audio 0 RTP/AVP 8',
        'm=application 0 RTP/AVP 107',
      ].join('\n'),
    );
    expect(sdp.control).toBeNull();
    const [video, audio, data] = sdp.tracks;
    expect(video!.encoding).toBe('H265');
    expect(video!.fmtp.get('profile-level-id')).toBe('4d001f');
    expect(video!.fmtp.has('broken')).toBe(false);
    expect(spropParameterSets(video!).map((nal) => [...nal])).toEqual([
      [0x67, 0x4d, 0x00, 0x1f, 0xf4, 0x02, 0x80, 0x2d, 0xc8],
      [0x68, 0xee, 0x3c, 0x80],
    ]);
    expect(video!.control).toBe('rtsp://camera/stream/video');
    // Статический PT 8 без rtpmap — PCMA/8000; неизвестный без rtpmap — пусто.
    expect({ encoding: audio!.encoding, clockRate: audio!.clockRate }).toEqual({ encoding: 'PCMA', clockRate: 8000 });
    expect({ encoding: data!.encoding, clockRate: data!.clockRate, control: data!.control }).toEqual({ encoding: '', clockRate: 0, control: null });
  });
});

describe('resolveControlUrl', () => {
  const base = 'rtsp://10.0.0.5:554/Streaming/Channels/101';

  it('относительный — к базовому, полный — как есть, «*» и пусто — сам базовый', () => {
    expect(resolveControlUrl(base, 'trackID=1')).toBe(`${base}/trackID=1`);
    expect(resolveControlUrl(`${base}/`, 'trackID=2')).toBe(`${base}/trackID=2`);
    expect(resolveControlUrl(base, 'RTSP://other/track')).toBe('RTSP://other/track');
    expect(resolveControlUrl(base, '*')).toBe(base);
    expect(resolveControlUrl(base, null)).toBe(base);
  });
});
