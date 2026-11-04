import { describe, expect, it } from 'bun:test';
import { decodeMediaJson, encodeMediaFrame, MEDIA_FRAME_TYPES, MediaFrameReader, type MediaEnd } from '@reflex/shared';
import { MediaViewer, type MediaSink } from './media-viewer';

/** Ответ HTTP в памяти: `full` — буфер полон, `write` вернёт `false`. */
class FakeSink implements MediaSink {
  readonly written: Uint8Array[] = [];
  full = false;
  ended = false;
  destroyed = false;
  private drain: (() => void) | null = null;

  write(chunk: Uint8Array): boolean {
    this.written.push(chunk);
    return !this.full;
  }

  on(_event: 'drain', listener: () => void): void {
    this.drain = listener;
  }

  end(): void {
    this.ended = true;
  }

  destroy(): void {
    this.destroyed = true;
  }

  emitDrain(): void {
    this.full = false;
    this.drain?.();
  }

  types(): number[] {
    return this.written.map((chunk) => chunk[0]!);
  }
}

const INIT = encodeMediaFrame(MEDIA_FRAME_TYPES.init, 0, Uint8Array.of(1));
const KEY = encodeMediaFrame(MEDIA_FRAME_TYPES.keyframe, 0, Uint8Array.of(2));
const P = encodeMediaFrame(MEDIA_FRAME_TYPES.video, 3600, Uint8Array.of(3));
// Как у терминала: 320 байт (40 мс) на пакет (разведка 173).
const audio = (ts: number) => encodeMediaFrame(MEDIA_FRAME_TYPES.audio, ts, new Uint8Array(320));
const { init: I, keyframe: K, video: V, audio: A } = MEDIA_FRAME_TYPES;

function viewer(sink: FakeSink, slowViewerMs = 5_000): MediaViewer {
  return new MediaViewer('v1', 'u1', sink, { audioBacklogMs: 500, slowViewerMs });
}

describe('MediaViewer — что уходит одному зрителю', () => {
  it('hearsAudio false — превью без звука, видео идёт', () => {
    const sink = new FakeSink();
    const v = new MediaViewer('v1', 'u1', sink, { audioBacklogMs: 500, slowViewerMs: 5_000 }, () => false);
    v.video(KEY, true, INIT);
    v.audio(audio(160), 160, 8000);
    expect(sink.types()).toEqual([I, K]);
  });

  it('до ключевого кадра нет ни видео, ни звука; init — перед ключевым кадром', () => {
    const sink = new FakeSink();
    const v = viewer(sink);
    v.audio(audio(0), 0, 8000);
    v.video(P, false, INIT);
    v.video(KEY, true, INIT);
    v.video(P, false, INIT);
    v.audio(audio(160), 160, 8000);
    expect(sink.types()).toEqual([I, K, V, A]);
  });

  it('init повторяется, только когда сменился (переподключение, другой кодек)', () => {
    const sink = new FakeSink();
    const v = viewer(sink);
    v.video(KEY, true, INIT);
    v.video(KEY, true, INIT);
    const other = encodeMediaFrame(MEDIA_FRAME_TYPES.init, 0, Uint8Array.of(9));
    v.video(KEY, true, other);
    expect(sink.types()).toEqual([I, K, K, I, K]);
  });

  it('затор: видео выбрасывается, после drain — ждём ключевой кадр', () => {
    const sink = new FakeSink();
    const v = viewer(sink);
    v.video(KEY, true, INIT);
    sink.full = true;
    v.video(P, false, INIT); // ушёл, но буфер полон — затор
    v.video(P, false, INIT); // выброшен
    sink.emitDrain();
    v.video(P, false, INIT); // без опоры — не уходит
    v.video(KEY, true, INIT);
    expect(sink.types()).toEqual([I, K, V, K]);
  });

  it('ключевой кадр больше буфера: false и сразу drain — следующий P-кадр уходит без ожидания', () => {
    const sink = new FakeSink();
    const v = viewer(sink);
    sink.full = true;
    v.video(KEY, true, INIT);
    sink.emitDrain();
    v.video(P, false, INIT);
    expect(sink.types()).toEqual([I, K, V]);
  });

  it('звук в заторе копится не дольше 0,5 с и уходит по drain', () => {
    const sink = new FakeSink();
    const v = viewer(sink);
    v.video(KEY, true, INIT);
    sink.full = true;
    v.video(P, false, INIT);
    sink.written.length = 0;
    // 1 с звука по 40 мс: остаются последние 0,5 с (12 кусков по 320 отсчётов < 4000).
    for (let ts = 0; ts < 8000; ts += 320) v.audio(audio(ts), ts, 8000);
    expect(sink.written).toHaveLength(0);
    sink.emitDrain();
    const frames = new MediaFrameReader().push(Uint8Array.from(sink.written.flatMap((chunk) => [...chunk])));
    expect(frames.map((frame) => frame.timestamp)).toEqual([4160, 4480, 4800, 5120, 5440, 5760, 6080, 6400, 6720, 7040, 7360, 7680]);
  });

  it('затор снова посреди досылки звука — остаток ждёт следующего drain', () => {
    const sink = new FakeSink();
    const v = viewer(sink);
    v.video(KEY, true, INIT);
    sink.full = true;
    v.video(P, false, INIT);
    v.audio(audio(0), 0, 8000);
    v.audio(audio(320), 320, 8000);
    sink.written.length = 0;
    // Буфер снова полон сразу после первой досланной записи.
    const write = sink.write.bind(sink);
    sink.write = (chunk) => {
      write(chunk);
      return false;
    };
    sink.emitDrain();
    expect(sink.written.map((chunk) => new DataView(chunk.buffer).getUint32(1))).toEqual([0]);
    sink.write = write;
    sink.emitDrain();
    expect(sink.written.map((chunk) => new DataView(chunk.buffer).getUint32(1))).toEqual([0, 320]);
  });

  it('heartbeat и reconnecting в затор не пишутся', () => {
    const sink = new FakeSink();
    const v = viewer(sink);
    const heartbeat = encodeMediaFrame(MEDIA_FRAME_TYPES.heartbeat, 0);
    v.signal(heartbeat);
    sink.full = true;
    v.signal(heartbeat);
    v.signal(heartbeat);
    expect(sink.types()).toEqual([MEDIA_FRAME_TYPES.heartbeat, MEDIA_FRAME_TYPES.heartbeat]);
  });

  it('после reset — снова init и ключевой кадр, звук до них не идёт', () => {
    const sink = new FakeSink();
    const v = viewer(sink);
    v.video(KEY, true, INIT);
    v.reset();
    v.audio(audio(0), 0, 8000);
    v.video(P, false, INIT);
    v.video(KEY, true, INIT);
    expect(sink.types()).toEqual([I, K, I, K]);
  });

  it('медленный — затор дольше slowViewerMs; закрытие рвёт соединение без кадра end', () => {
    const sink = new FakeSink();
    const v = viewer(sink, 100);
    v.video(KEY, true, INIT);
    expect(v.isSlow(performance.now() + 1_000)).toBe(false);
    sink.full = true;
    v.video(P, false, INIT);
    expect(v.isSlow(performance.now())).toBe(false);
    expect(v.isSlow(performance.now() + 200)).toBe(true);
    const written = sink.written.length;
    v.end('slow');
    expect(sink.destroyed).toBe(true);
    expect(sink.written).toHaveLength(written);
  });

  it('end — кадр end с причиной и закрытие; после него ничего не пишется, повтор не нужен', () => {
    const sink = new FakeSink();
    const v = viewer(sink);
    v.end('forbidden');
    v.end('shutdown');
    v.video(KEY, true, INIT);
    v.audio(audio(0), 0, 8000);
    v.signal(encodeMediaFrame(MEDIA_FRAME_TYPES.heartbeat, 0));
    sink.emitDrain();
    expect(sink.types()).toEqual([MEDIA_FRAME_TYPES.end]);
    expect(decodeMediaJson<MediaEnd>({ type: MEDIA_FRAME_TYPES.end, timestamp: 0, data: sink.written[0]!.subarray(9) })).toEqual({
      reason: 'forbidden',
    });
    expect(sink.ended).toBe(true);
  });

  it('мёртвое соединение (write бросает) не роняет раздачу', () => {
    const sink = new FakeSink();
    sink.write = () => {
      throw new Error('socket closed');
    };
    sink.end = () => {
      throw new Error('socket closed');
    };
    const v = viewer(sink);
    v.video(KEY, true, INIT);
    v.end('shutdown');
    expect(sink.ended).toBe(false);
  });
});
