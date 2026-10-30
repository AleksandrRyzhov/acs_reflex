import { describe, expect, it } from 'bun:test';
import {
  decodeMediaJson,
  encodeMediaFrame,
  encodeMediaJsonFrame,
  MEDIA_FRAME_HEADER_BYTES,
  MEDIA_FRAME_MAX_BYTES,
  MEDIA_FRAME_TYPES,
  MediaFrameReader,
  type MediaEnd,
  type MediaInit,
} from './media-frame';

describe('кадрирование потока домофона', () => {
  it('заголовок: тип, метка и длина big-endian, затем данные', () => {
    const frame = encodeMediaFrame(MEDIA_FRAME_TYPES.keyframe, 0x01020304, Uint8Array.of(0xaa, 0xbb));
    expect([...frame]).toEqual([2, 1, 2, 3, 4, 0, 0, 0, 2, 0xaa, 0xbb]);
  });

  it('метка — 32 бита без знака: 0xFFFFFFFF не становится отрицательной', () => {
    const [frame] = new MediaFrameReader().push(encodeMediaFrame(MEDIA_FRAME_TYPES.video, 0xffffffff, Uint8Array.of(1)));
    expect(frame!.timestamp).toBe(0xffffffff);
  });

  it('heartbeat — пустой кадр из одного заголовка', () => {
    expect(encodeMediaFrame(MEDIA_FRAME_TYPES.heartbeat, 0)).toHaveLength(MEDIA_FRAME_HEADER_BYTES);
  });

  it('init и end — JSON туда и обратно', () => {
    const init: MediaInit = { codec: 'avc1.420032', audio: 'pcmu', sampleRate: 8000 };
    const reader = new MediaFrameReader();
    const [first, second] = reader.push(
      Uint8Array.from([...encodeMediaJsonFrame(MEDIA_FRAME_TYPES.init, init), ...encodeMediaJsonFrame(MEDIA_FRAME_TYPES.end, { reason: 'slow' })]),
    );
    expect(first!.type).toBe(MEDIA_FRAME_TYPES.init);
    expect(decodeMediaJson<MediaInit>(first!)).toEqual(init);
    expect(decodeMediaJson<MediaEnd>(second!)).toEqual({ reason: 'slow' });
  });

  it('кадры, разрезанные на куски по байту, собираются целиком и по порядку', () => {
    const stream = Uint8Array.from([
      ...encodeMediaFrame(MEDIA_FRAME_TYPES.keyframe, 3600, Uint8Array.of(0, 0, 0, 1, 0x65)),
      ...encodeMediaFrame(MEDIA_FRAME_TYPES.audio, 160, new Uint8Array(160).fill(0xff)),
      ...encodeMediaFrame(MEDIA_FRAME_TYPES.heartbeat, 0),
    ]);
    const reader = new MediaFrameReader();
    const frames = [...stream].flatMap((byte) => reader.push(Uint8Array.of(byte)));
    expect(frames.map((frame) => [frame.type, frame.timestamp, frame.data.length])).toEqual([
      [MEDIA_FRAME_TYPES.keyframe, 3600, 5],
      [MEDIA_FRAME_TYPES.audio, 160, 160],
      [MEDIA_FRAME_TYPES.heartbeat, 0, 0],
    ]);
    expect(reader.pending).toBe(0);
  });

  it('недособранный кадр ждёт следующего куска', () => {
    const frame = encodeMediaFrame(MEDIA_FRAME_TYPES.video, 1, new Uint8Array(100).fill(7));
    const reader = new MediaFrameReader();
    expect(reader.push(frame.subarray(0, 50))).toEqual([]);
    expect(reader.pending).toBe(50);
    const [done] = reader.push(frame.subarray(50));
    expect(done!.data).toEqual(new Uint8Array(100).fill(7));
  });

  it('данные кадра — копия: изменение куска после разбора кадр не портит', () => {
    const chunk = encodeMediaFrame(MEDIA_FRAME_TYPES.video, 1, Uint8Array.of(1, 2, 3));
    const [frame] = new MediaFrameReader().push(chunk);
    chunk.fill(0);
    expect([...frame!.data]).toEqual([1, 2, 3]);
  });

  it('неизвестный тип — поток испорчен', () => {
    const bad = encodeMediaFrame(MEDIA_FRAME_TYPES.video, 0);
    bad[0] = 42;
    expect(() => new MediaFrameReader().push(bad)).toThrow('unknown frame type 42');
  });

  it('длина больше предела — поток испорчен, не ждём 4 ГБ', () => {
    const header = encodeMediaFrame(MEDIA_FRAME_TYPES.video, 0);
    new DataView(header.buffer).setUint32(5, MEDIA_FRAME_MAX_BYTES + 1);
    expect(() => new MediaFrameReader().push(header)).toThrow('frame of');
  });
});
