import {
  INTERCOM_TALK_SEQ_HEADER,
  type IncomingCallView,
  type IntercomStatus,
  type IntercomTalkStarted,
  type MissedCallView,
  type UserIntercomNumber,
} from '@reflex/shared';
import { api, apiRequest, apiStream } from './client';

/** Домофония (шаги 175–177, 179): видео терминала, статус, разговор, вызовы по номеру. */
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

  /** Живые вызовы, где я адресат (шаг 215). */
  myCalls: () => api.get<IncomingCallView[]>('/intercom/calls/mine'),

  /** Номера, где я адресат: кнопки звука и уведомлений в меню (шаг 179). */
  myNumbers: () => api.get<UserIntercomNumber[]>('/intercom/calls/my-numbers'),

  /** Видео терминала вызова: до ответа — без звука. */
  callMedia: (callId: string, signal: AbortSignal) => apiStream(`/intercom/calls/${callId}/media`, { signal }),

  /** Ответ: разговор уже открыт сервером — голос шлётся по `talkId`. */
  answer: (callId: string) => api.post<IntercomTalkStarted>(`/intercom/calls/${callId}/answer`),

  decline: (callId: string) => api.post<void>(`/intercom/calls/${callId}/decline`),

  hangUp: (callId: string) => api.post<void>(`/intercom/calls/${callId}/hangup`),

  door: (callId: string) => api.post<void>(`/intercom/calls/${callId}/door`),

  /** Мои пропущенные вызовы с `since` (шаг 217). Снимок — `missedCallSnapshotUrl(id)`. */
  myMissed: (since: string) => api.get<MissedCallView[]>(`/intercom/calls/missed?since=${encodeURIComponent(since)}`),
};
