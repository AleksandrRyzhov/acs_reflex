import { UI_MESSAGES } from '@reflex/shared';
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../../api/client';
import { intercomApi } from '../../api/intercom';
import { TALK_SAMPLE_RATE } from './audio-dsp';
import type { IntercomAudio, MicCapture } from './intercom-audio';
import { TalkUploader } from './talk-uploader';

const T = UI_MESSAGES.intercom;

/** 100 мс тишины µ-law (0xFF — ноль). */
const SILENCE = new Uint8Array(TALK_SAMPLE_RATE / 10).fill(0xff);
const SILENCE_PERIOD_MS = 100;

const MIC_CONSTRAINTS: MediaStreamConstraints = {
  audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
};

export type CallTalkState = 'starting' | 'live' | 'noMic' | 'ended';

export interface CallTalkProblem {
  readonly message: string;
  readonly hint?: string;
}

/**
 * Голос адресата в отвеченном вызове (шаг 179). Разговор открыл сервер при
 * ответе (`talkId`), поэтому, в отличие от «Говорить» шага 177, микрофон
 * включается сразу и идёт непрерывно — это телефонный разговор, эхо гасит
 * браузер (`echoCancellation`).
 *
 * Сервер закрывает разговор после 10 с без кусков звука (и кладёт трубку).
 * Микрофона нет (запрещён, не найден, страница без HTTPS) — шлём тишину в
 * том же темпе: адресат слышит посетителя, видит его и может открыть дверь,
 * а плашка говорит, что его самого не слышно.
 *
 * Трубку этот хук не кладёт: при размонтировании в StrictMode разговор
 * оборвался бы на первом же кадре. Кладёт её окно («Завершить»), закрытие
 * вкладки (`pagehide`, запрос с `keepalive`), а остальное сервер видит сам —
 * поток видео закрыт, кусков нет.
 */
export function useCallTalk(talkId: string, audio: IntercomAudio | null, audioReady: boolean) {
  const [state, setState] = useState<CallTalkState>('starting');
  const [problem, setProblem] = useState<CallTalkProblem | null>(null);
  const level = useRef(0);
  const stopRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (!audioReady) return;
    let cancelled = false;
    let stream: MediaStream | null = null;
    let capture: MicCapture | null = null;
    let silence: ReturnType<typeof setInterval> | undefined;

    const uploader = new TalkUploader(
      (seq, chunk) => intercomApi.sendAudio(talkId, seq, chunk),
      (error) => error instanceof ApiError && error.status !== 0,
      (error) => {
        if (cancelled) return;
        clearInterval(silence);
        setState('ended');
        setProblem({ message: T.talkEnded, hint: error instanceof ApiError ? error.message : undefined });
      },
    );
    // Тишина — с первой секунды: пока браузер спрашивает разрешение на микрофон, разговор не должен
    // закрыться по «нет звука 10 с». Микрофон заработал — тишина больше не нужна.
    silence = setInterval(() => uploader.push(SILENCE), SILENCE_PERIOD_MS);
    stopRef.current = () => {
      clearInterval(silence);
      uploader.stop();
    };
    const noMic = (reason: CallTalkProblem) => {
      if (cancelled) return;
      level.current = 0;
      setState('noMic');
      setProblem(reason);
    };

    void (async () => {
      const insecure = !window.isSecureContext || !navigator.mediaDevices?.getUserMedia;
      if (insecure || !audio) {
        noMic({ message: T.calls.noMicrophone, hint: insecure ? T.micInsecure : T.micFailed });
        return;
      }
      try {
        const opened = await navigator.mediaDevices.getUserMedia(MIC_CONSTRAINTS);
        // Окно закрыли, пока браузер спрашивал разрешение: очистка уже прошла — трек гасим здесь.
        if (cancelled) {
          opened.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = opened;
        await audio.resume().catch(() => undefined);
        const captured = await audio.capture(opened, ({ frame, rms }) => {
          level.current = rms;
          uploader.push(frame);
        });
        if (cancelled) {
          captured.close();
          opened.getTracks().forEach((track) => track.stop());
          return;
        }
        capture = captured;
        clearInterval(silence);
        setState('live');
      } catch (error) {
        noMic({ message: T.calls.noMicrophone, hint: describeMicFailure(error) });
      }
    })();

    const onPageHide = () => void intercomApi.stopTalk(talkId, true).catch(() => undefined);
    window.addEventListener('pagehide', onPageHide);

    return () => {
      cancelled = true;
      window.removeEventListener('pagehide', onPageHide);
      clearInterval(silence);
      uploader.stop();
      capture?.close();
      stream?.getTracks().forEach((track) => track.stop());
      level.current = 0;
    };
  }, [talkId, audio, audioReady]);

  return {
    state,
    problem,
    level,
    /** Перестать слать голос — перед «Завершить»: кусок, ушедший после трубки, получил бы 404. */
    stop: () => stopRef.current(),
  };
}

function describeMicFailure(error: unknown): string {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return T.micDenied;
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return T.micNotFound;
  return T.micFailed;
}
