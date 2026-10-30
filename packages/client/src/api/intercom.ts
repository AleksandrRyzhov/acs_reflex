import { INTERCOM_TALK_SEQ_HEADER, type IntercomStatus, type IntercomTalkStarted } from '@reflex/shared';
import { api, apiRequest, apiStream } from './client';

/** Домофония (шаги 175–177): видео терминала, статус, разговор. */
export const intercomApi = {
  /** Поток кадров `shared/intercom/media-frame.ts`; рвётся `signal`. */
  media: (deviceId: string, signal: AbortSignal) => apiStream(`/intercom/${deviceId}/media`, { signal }),

  status: (deviceId: string) => api.get<IntercomStatus>(`/intercom/${deviceId}/status`),

  startTalk: (deviceId: string) => api.post<IntercomTalkStarted>(`/intercom/${deviceId}/talk`),

  /** Кусок голоса µ-law; номер — по порядку, повтор и опоздавший сервер игнорирует. */
  sendAudio: (talkId: string, seq: number, chunk: Uint8Array<ArrayBuffer>) =>
    apiRequest<void>(`/intercom/talk/${talkId}/audio`, {
      method: 'POST',
      body: new Blob([chunk], { type: 'application/octet-stream' }),
      headers: { [INTERCOM_TALK_SEQ_HEADER]: String(seq) },
    }),

  /** `keepalive` — запрос доживает до сервера, даже если вкладку закрывают. */
  stopTalk: (talkId: string, keepalive = false) => api.delete<void>(`/intercom/talk/${talkId}`, { keepalive }),
};
