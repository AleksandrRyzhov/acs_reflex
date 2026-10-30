import { describe, expect, it } from 'bun:test';
import { avcCodecString, avcCodecStringOfFrame } from './avc-codec-string';

describe('avcCodecString', () => {
  it('профиль, флаги ограничений и уровень — шестнадцатерично после avc1.', () => {
    // Терминал (разведка 173, Д6): Baseline, уровень 5.0.
    expect(avcCodecString(Uint8Array.of(0x67, 0x42, 0x00, 0x32, 0xab))).toBe('avc1.420032');
    // Main 3.1 фейкового RTSP-сервера.
    expect(avcCodecString(Uint8Array.of(0x67, 0x4d, 0x00, 0x1f, 0xf4, 0x02, 0x80, 0x2d, 0xc8))).toBe('avc1.4d001f');
    // Constrained Baseline 3.0 и High 4.0; NRI в заголовке NAL на строку не влияет.
    expect(avcCodecString(Uint8Array.of(0x27, 0x42, 0xe0, 0x1e))).toBe('avc1.42e01e');
    expect(avcCodecString(Uint8Array.of(0x67, 0x64, 0x00, 0x28, 0xac))).toBe('avc1.640028');
  });

  it('не SPS или короче 4 байт — ошибка разработчика', () => {
    expect(() => avcCodecString(Uint8Array.of(0x68, 0xee, 0x3c, 0x80))).toThrow();
    expect(() => avcCodecString(Uint8Array.of(0x67, 0x42, 0x00))).toThrow();
  });
});

describe('avcCodecStringOfFrame', () => {
  const start = [0, 0, 0, 1];

  it('SPS ищется среди NAL кадра Annex B, не обязательно первым', () => {
    const frame = Uint8Array.of(...start, 0x09, 0xf0, ...start, 0x67, 0x42, 0x00, 0x32, 0xab, ...start, 0x68, 0xce, ...start, 0x65, 1, 2, 3);
    expect(avcCodecStringOfFrame(frame)).toBe('avc1.420032');
  });

  it('кадр без SPS или с обрезанным SPS — null', () => {
    expect(avcCodecStringOfFrame(Uint8Array.of(...start, 0x41, 1, 2, 3, 4, 5))).toBeNull();
    expect(avcCodecStringOfFrame(Uint8Array.of(...start, 0x67, 0x42, 0x00))).toBeNull();
  });
});
