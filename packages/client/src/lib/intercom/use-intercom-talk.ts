import { UI_MESSAGES } from '@reflex/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../../api/client';
import { intercomApi } from '../../api/intercom';
import { queryKeys } from '../query-keys';
import type { IntercomAudio, MicCapture } from './intercom-audio';
import { TalkUploader } from './talk-uploader';

const T = UI_MESSAGES.intercom;

export type TalkState = 'idle' | 'starting' | 'live';

/** Почему разговор не начался или прервался — для плашки под кнопками. */
export interface TalkProblem {
  readonly message: string;
  /** Подсказка, как исправить (разрешить микрофон). */
  readonly hint?: string;
}

/** Ограничения микрофона (шаг 177): эхоподавление — в браузере, сервер звук не обрабатывает. */
const MIC_CONSTRAINTS: MediaStreamConstraints = {
  audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
};

interface ActiveTalk {
  talkId: string | null;
  stream: MediaStream | null;
  capture: MicCapture | null;
  uploader: TalkUploader | null;
}

/**
 * Разговор оператора с терминалом (шаг 177): нажали «Говорить» (или держат
 * пробел) — микрофон → ворклет `pcmu-encoder` → пачки по 100 мс на сервер.
 *
 * Хотят говорить = переключатель **или** пробел; разговор догоняет желание по
 * очереди: начало (микрофон, затем `POST …/talk`) и конец (`track.stop()`,
 * `DELETE`) не перекрываются, и быстрое нажатие-отпускание не оставит
 * открытый канал. Микрофон спрашивается до открытия канала: отказ в доступе не
 * пишет в журнал пустой разговор.
 *
 * Разговор, закончившийся на сервере (тишина, предел времени, отзыв прав), —
 * `404` на кусок: здесь — конец и «Разговор завершён» с причиной сервера.
 * Размонтирование и закрытие вкладки (`pagehide`, запрос с `keepalive`)
 * заканчивают разговор.
 */
export function useIntercomTalk(deviceId: string, audio: IntercomAudio | null) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<TalkState>('idle');
  const [problem, setProblem] = useState<TalkProblem | null>(null);
  const [toggled, setToggled] = useState(false);
  const [held, setHeld] = useState(false);
  const level = useRef(0);
  const active = useRef<ActiveTalk | null>(null);
  const chain = useRef<Promise<void>>(Promise.resolve());
  const wanted = useRef(false);

  const refreshStatus = useCallback(
    () => queryClient.invalidateQueries({ queryKey: queryKeys.intercom.status(deviceId) }),
    [queryClient, deviceId],
  );

  /** Разговора не будет (или он кончился): причина — в плашку, кнопка и пробел — отпущены. */
  const refuse = useCallback((reason: TalkProblem) => {
    setProblem(reason);
    wanted.current = false;
    setToggled(false);
    setHeld(false);
  }, []);

  const finish = useCallback(async (talk: ActiveTalk, keepalive = false) => {
    talk.uploader?.stop();
    talk.capture?.close();
    talk.stream?.getTracks().forEach((track) => track.stop());
    level.current = 0;
    if (talk.talkId) await intercomApi.stopTalk(talk.talkId, keepalive).catch(() => undefined);
  }, []);

  const begin = useCallback(async (): Promise<void> => {
    // Микрофон браузер даёт только в защищённом контексте: HTTPS или localhost (ADR-0033, п. 8).
    const insecure = !window.isSecureContext || !navigator.mediaDevices?.getUserMedia;
    if (insecure || !audio) {
      refuse({ message: insecure ? T.micInsecure : T.micFailed });
      return;
    }
    const talk: ActiveTalk = { talkId: null, stream: null, capture: null, uploader: null };
    active.current = talk;
    setState('starting');
    setProblem(null);
    try {
      talk.stream = await navigator.mediaDevices.getUserMedia(MIC_CONSTRAINTS);
      if (!wanted.current) throw new Cancelled();
      talk.talkId = (await intercomApi.startTalk(deviceId)).talkId;
      if (!wanted.current) throw new Cancelled();
      const talkId = talk.talkId;
      talk.uploader = new TalkUploader(
        (seq, chunk) => intercomApi.sendAudio(talkId, seq, chunk),
        (error) => error instanceof ApiError && error.status !== 0,
        (error) => {
          if (active.current !== talk) return;
          // Разговора на сервере уже нет — DELETE не нужен.
          talk.talkId = null;
          refuse({ message: T.talkEnded, hint: error instanceof ApiError ? error.message : undefined });
        },
      );
      await audio.resume().catch(() => undefined);
      talk.capture = await audio.capture(talk.stream, ({ frame, rms }) => {
        level.current = rms;
        talk.uploader?.push(frame);
      });
      if (!wanted.current) throw new Cancelled();
      setState('live');
    } catch (error) {
      active.current = null;
      await finish(talk);
      setState('idle');
      if (!(error instanceof Cancelled)) refuse(describeTalkFailure(error));
      // «Занято» — статус перечитывается сразу: кнопка станет «Сейчас говорит …».
      void refreshStatus();
    }
  }, [audio, deviceId, finish, refreshStatus, refuse]);

  const end = useCallback(async (): Promise<void> => {
    const talk = active.current;
    active.current = null;
    if (!talk) return;
    setState('idle');
    await finish(talk);
    void refreshStatus();
  }, [finish, refreshStatus]);

  // Желание (переключатель или пробел) → разговор, по одному шагу за раз.
  useEffect(() => {
    const want = toggled || held;
    wanted.current = want;
    chain.current = chain.current.then(() => {
      if (wanted.current && !active.current) return begin();
      if (!wanted.current && active.current) return end();
      return undefined;
    });
  }, [toggled, held, begin, end]);

  // Закрытие окна или уход со страницы — конец разговора; закрытие вкладки — запрос с keepalive.
  useEffect(() => {
    const onPageHide = () => {
      const talk = active.current;
      active.current = null;
      wanted.current = false;
      if (talk) void finish(talk, true);
    };
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      onPageHide();
    };
  }, [finish]);

  return {
    state,
    problem,
    /** RMS последнего кадра микрофона 0…1 — полоска уровня читает его сама, без перерисовок окна. */
    level,
    toggled,
    toggle: () => setToggled((value) => !value),
    /** «Нажми и говори»: пробел нажат / отпущен. */
    hold: setHeld,
    dismissProblem: () => setProblem(null),
  };
}

class Cancelled extends Error {}

function describeTalkFailure(error: unknown): TalkProblem {
  if (error instanceof ApiError) return { message: error.message };
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return { message: T.micDenied, hint: T.micDeniedHow };
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return { message: T.micNotFound };
  return { message: T.micFailed };
}
