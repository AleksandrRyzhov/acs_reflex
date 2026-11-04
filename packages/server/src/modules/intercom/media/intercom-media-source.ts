import type { AccessUnit } from './h264-depacketizer';
import type { AudioChunk } from './rtsp-session';

/**
 * Куда источник кладёт кадры. Хаб пишет один буфер кадра всем зрителям
 * и не копирует его ещё раз.
 */
export interface IntercomMediaSink {
  video(unit: AccessUnit): void;
  audio(chunk: AudioChunk): void;
}

/**
 * Откуда у устройства видео и звук (шаг 216): сессия RTSP или RTP SIP-вызова.
 * Пока вызова нет, сессия сама открывает RTSP. На время разговора хаб
 * подменяет источник на SIP и RTSP не держит.
 */
export interface IntercomMediaSource {
  readonly kind: 'rtsp' | 'sip';
  start(sink: IntercomMediaSink): void;
  stop(): void;
}
