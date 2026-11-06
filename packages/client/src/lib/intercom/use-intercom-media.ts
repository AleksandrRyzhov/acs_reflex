import {
  decodeMediaJson,
  MEDIA_FRAME_TYPES,
  MEDIA_HEARTBEAT_MS,
  MediaFrameReader,
  type MediaEnd,
  type MediaEndReason,
  type MediaFrame,
  type MediaInit,
} from '@reflex/shared';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { ApiError } from '../../api/client';
import { intercomApi } from '../../api/intercom';
import { VideoRenderer, type VideoSupport } from './video-renderer';

export type IntercomMediaPhase =
  | { readonly kind: 'connecting' }
  | { readonly kind: 'live' }
  | { readonly kind: 'reconnecting' }
  /** Сервер закрыл поток кадром `end`. */
  | { readonly kind: 'ended'; readonly reason: MediaEndReason }
  /** Сервер отказал до начала потока (устройство недоступно, зрителей много, нет права): текст — с сервера. */
  | { readonly kind: 'failed'; readonly message: string };

/** Куда уходит звук терминала: `IntercomAudio`. */
export interface IntercomAudioSink {
  play(inputRate: number): Promise<void>;
  push(mulaw: Uint8Array): void;
}

/**
 * Чей поток: устройства (`GET /intercom/:deviceId/media`, право `intercom.use`)
 * или вызова (`GET /intercom/calls/:callId/media`, адресат — шаг 179).
 */
export type IntercomMediaTarget = { readonly deviceId: string } | { readonly callId: string };

/** Нет ни кадра, ни heartbeat столько времени — соединение мертво (сеть, nginx), переподключаемся. */
const SILENCE_TIMEOUT_MS = MEDIA_HEARTBEAT_MS * 3;
/** Паузы между попытками после обрыва сети; дальше — последняя. */
const RETRY_DELAYS_MS = [1_000, 2_000, 5_000];

/**
 * Видео и звук терминала (шаг 177): поток `target` →
 * `MediaFrameReader` → видео в `canvas` (`VideoRenderer`), звук — в `audio`.
 *
 * Не TanStack Query: это не данные с GET, а бесконечный поток — как
 * `EventSource` в `SseProvider` (docs/modules/client.md, «Правила»). `fetch` с
 * `AbortController`: `enabled = false`, смена устройства или размонтирование
 * рвут поток — сервер видит закрытие и освобождает место зрителя.
 *
 * Обрыв сети (поток кончился без `end`, тишина дольше 15 с) — переподключение
 * через 1, 2, 5 с, пока окно открыто. Отказ сервера и кадр `end` —
 * окончательно: `retry()` пробует снова по кнопке.
 */
export function useIntercomMedia(
  target: IntercomMediaTarget,
  enabled: boolean,
  canvasRef: RefObject<HTMLCanvasElement | null>,
  audio: IntercomAudioSink | null,
): { phase: IntercomMediaPhase; videoSupport: VideoSupport; retry: () => void } {
  const [phase, setPhase] = useState<IntercomMediaPhase>({ kind: 'connecting' });
  const [videoSupport, setVideoSupport] = useState<VideoSupport>('unknown');
  const [attempt, setAttempt] = useState(0);
  const audioRef = useRef(audio);
  audioRef.current = audio;
  // Строка, а не объект: новый литерал цели на каждой отрисовке не должен рвать поток.
  const source = 'callId' in target ? `call:${target.callId}` : `device:${target.deviceId}`;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!enabled || !canvas) return;
    const controller = new AbortController();
    const renderer = new VideoRenderer(canvas, setVideoSupport);
    setPhase({ kind: 'connecting' });

    const handle = (frame: MediaFrame): boolean => {
      switch (frame.type) {
        case MEDIA_FRAME_TYPES.init: {
          const init = decodeMediaJson<MediaInit>(frame);
          renderer.init(init.codec);
          if (init.audio === 'pcmu') void audioRef.current?.play(init.sampleRate).catch(() => undefined);
          return true;
        }
        case MEDIA_FRAME_TYPES.keyframe:
          setPhase((current) => (current.kind === 'live' ? current : { kind: 'live' }));
          renderer.decode(true, frame.timestamp, frame.data);
          return true;
        case MEDIA_FRAME_TYPES.video:
          renderer.decode(false, frame.timestamp, frame.data);
          return true;
        case MEDIA_FRAME_TYPES.audio:
          audioRef.current?.push(frame.data);
          return true;
        case MEDIA_FRAME_TYPES.reconnecting:
          setPhase({ kind: 'reconnecting' });
          return true;
        case MEDIA_FRAME_TYPES.end:
          setPhase({ kind: 'ended', reason: decodeMediaJson<MediaEnd>(frame).reason });
          return false;
        default:
          return true;
      }
    };

    void (async () => {
      for (let retry = 0; !controller.signal.aborted; retry++) {
        if (retry > 0) {
          setPhase({ kind: 'reconnecting' });
          await delay(RETRY_DELAYS_MS[Math.min(retry - 1, RETRY_DELAYS_MS.length - 1)]!, controller.signal);
          if (controller.signal.aborted) return;
        }
        try {
          const finished = await readStream(source, controller.signal, handle);
          if (finished) return;
          // Кадры шли — счёт пауз начинается заново.
          retry = 0;
        } catch (error) {
          if (controller.signal.aborted) return;
          // status 0 — ответа нет вовсе (сеть): пробуем снова; ответ сервера — окончательно.
          if (error instanceof ApiError && error.status !== 0) {
            setPhase({ kind: 'failed', message: error.message });
            return;
          }
        }
      }
    })();

    return () => {
      controller.abort();
      renderer.close();
    };
  }, [source, enabled, attempt, canvasRef]);

  return { phase, videoSupport, retry: () => setAttempt((value) => value + 1) };
}

/**
 * Читает поток до конца. `true` — сервер закрыл его кадром `end` (дальше не
 * читать); `false` — поток оборвался или замолчал (переподключиться).
 * Бросает `ApiError`, если сервер отказал до начала потока.
 */
async function readStream(source: string, outer: AbortSignal, handle: (frame: MediaFrame) => boolean): Promise<boolean> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  outer.addEventListener('abort', abort);
  let watchdog = setTimeout(abort, SILENCE_TIMEOUT_MS);
  try {
    const body = await openStream(source, controller.signal);
    const reader = body.getReader();
    const frames = new MediaFrameReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return false;
      clearTimeout(watchdog);
      watchdog = setTimeout(abort, SILENCE_TIMEOUT_MS);
      for (const frame of frames.push(value)) {
        if (!handle(frame)) {
          controller.abort();
          return true;
        }
      }
    }
  } catch (error) {
    // Наш же обрыв по тишине — как оборвавшийся поток; внешний — решит вызывающий.
    if (controller.signal.aborted && !outer.aborted) return false;
    throw error;
  } finally {
    clearTimeout(watchdog);
    outer.removeEventListener('abort', abort);
  }
}

function openStream(source: string, signal: AbortSignal): Promise<ReadableStream<Uint8Array>> {
  const [kind, id] = source.split(':') as ['call' | 'device', string];
  return kind === 'call' ? intercomApi.callMedia(id, signal) : intercomApi.media(id, signal);
}

function delay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done);
  });
}
