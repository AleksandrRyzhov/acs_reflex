import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'bun:test';
import { parseSdpOffer, planSdpAnswer, renderSdpAnswer } from './sdp-answer';

const SAMPLE = fileURLToPath(
  new URL('../../../../../../docs/iflow/recon/F-KD-3323PMC-V4.48.40/intercom/sip/invite-sdp-room.txt', import.meta.url),
);

const offer = readFileSync(SAMPLE, 'utf8');

describe('sdp-answer', () => {
  it('образец разведки: PCMU sendrecv, H.264 recvonly, без telephone-event', () => {
    const parsed = parseSdpOffer(offer);
    expect(parsed.media.map((section) => section.kind)).toEqual(['audio', 'video']);
    expect(parsed.media[0]?.direction).toBe('sendrecv');
    expect(parsed.media[1]?.direction).toBe('sendonly');
    expect(parsed.media[1]?.fmtp.get(96)).toContain('profile-level-id=42801F');

    const rendered = renderSdpAnswer(offer, { ip: '203.0.113.10', audioPort: 51636, videoPort: 51637 });
    expect(rendered).not.toBeNull();
    const sdp = rendered!.sdp;
    expect(sdp).toBe(
      [
        'v=0',
        'o=reflex 1 1 IN IP4 203.0.113.10',
        's=reflex',
        'c=IN IP4 203.0.113.10',
        't=0 0',
        'm=audio 51636 RTP/AVP 0',
        'a=rtpmap:0 PCMU/8000',
        'a=sendrecv',
        'm=video 51637 RTP/AVP 96',
        'a=rtpmap:96 H264/90000',
        'a=fmtp:96 packetization-mode=1',
        'a=recvonly',
        '',
      ].join('\r\n'),
    );
    expect(sdp).not.toContain('telephone-event');
    expect(sdp).not.toContain('profile-level-id');
    expect(planSdpAnswer(offer)?.audio).toEqual({ payloadType: 0, codec: 'PCMU', port: 9654 });
    expect(planSdpAnswer(offer)?.video).toEqual({ payloadType: 96, port: 9856 });
  });

  it('без видео — одна строка m=, звук тот же', () => {
    const audioOnly = offer.split(/\r?\nm=video/)[0]!;
    const rendered = renderSdpAnswer(audioOnly, { ip: '10.0.0.1', audioPort: 40000, videoPort: 40001 });
    expect(rendered!.sdp).toContain('m=audio 40000 RTP/AVP 0');
    expect(rendered!.sdp).not.toContain('m=video');
    expect(rendered!.plan.video).toBeNull();
    expect(rendered!.sdp).toContain('a=sendrecv');
  });

  it('нет PCMU — PCMA; нет обоих — план пуст', () => {
    const pcma = offer.replace('m=audio 9654 RTP/AVP 98 115 0 8 103 104 100 18 101', 'm=audio 9654 RTP/AVP 8 18');
    const rendered = renderSdpAnswer(pcma, { ip: '10.0.0.1', audioPort: 1, videoPort: 2 });
    expect(rendered!.sdp).toContain('m=audio 1 RTP/AVP 8');
    expect(rendered!.sdp).toContain('a=rtpmap:8 PCMA/8000');
    expect(rendered!.plan.audio.codec).toBe('PCMA');

    const neither = offer.replace('m=audio 9654 RTP/AVP 98 115 0 8 103 104 100 18 101', 'm=audio 9654 RTP/AVP 98');
    expect(planSdpAnswer(neither)).toBeNull();
    expect(renderSdpAnswer(neither, { ip: '10.0.0.1', audioPort: 1, videoPort: 2 })).toBeNull();
  });

  it('PCMU раньше PCMA, даже если в списке он позже; прочая m= — порт 0', () => {
    const swapped = 'v=0\r\nm=audio 9 RTP/AVP 8 0\r\na=rtpmap:8 PCMA/8000\r\na=rtpmap:0 PCMU/8000\r\nm=application 9 UDP/BFCP *\r\n';
    const rendered = renderSdpAnswer(swapped, { ip: '10.0.0.1', audioPort: 4, videoPort: 5 })!;
    expect(rendered.plan.audio).toEqual({ payloadType: 0, codec: 'PCMU', port: 9 });
    expect(rendered.sdp).toContain('m=audio 4 RTP/AVP 0');
    expect(rendered.sdp).toContain('m=application 0 UDP/BFCP *');
    expect(rendered.sdp.match(/^m=/gm)).toHaveLength(2);
  });
});
