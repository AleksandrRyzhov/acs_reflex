import type { IncomingHttpHeaders } from 'node:http';
import type { Readable } from 'node:stream';
import { AppException } from '@reflex/shared';

/** Входящий запрос: поток тела и заголовки — ровно то, что нужно функции. */
export type RawBodyRequest = Readable & { headers: IncomingHttpHeaders };

const BYTES_IN_MB = 1024 * 1024;

/**
 * Читает сырое тело запроса (шаг 68: фото приходит телом `image/*`, не
 * multipart). NestJS разбирает только JSON и urlencoded, поэтому поток
 * `image/*` доходит сюда нетронутым.
 *
 * `Content-Length` больше предела — отказ сразу, без чтения. Но заголовок
 * может врать или отсутствовать (chunked), поэтому байты считаются и при
 * чтении, и чтение прерывается на первом куске сверх предела: в память
 * никогда не попадает больше `maxBytes` плюс один кусок.
 *
 * При превышении поток ставится на паузу, а не уничтожается: уничтоженный
 * запрос закрыл бы сокет раньше, чем клиент получит ответ 413.
 *
 * @param tooLarge отказ сверх предела; по умолчанию — `photo.tooLarge` в мегабайтах
 *   (кусок звука в 1600 байт — свой код, шаг 176).
 */
export function readRawBody(
  request: RawBodyRequest,
  maxBytes: number,
  tooLarge: () => AppException = () => new AppException('photo.tooLarge', { maxMb: Math.floor(maxBytes / BYTES_IN_MB) }),
): Promise<Uint8Array> {
  const declared = Number(request.headers['content-length']);
  if (Number.isFinite(declared) && declared > maxBytes) return Promise.reject(tooLarge());

  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let received = 0;

    const cleanup = () => {
      request.off('data', onData);
      request.off('end', onEnd);
      request.off('error', onError);
    };
    const onData = (chunk: Buffer) => {
      received += chunk.length;
      if (received > maxBytes) {
        cleanup();
        request.pause();
        reject(tooLarge());
        return;
      }
      chunks.push(chunk);
    };
    const onEnd = () => {
      cleanup();
      resolve(new Uint8Array(Buffer.concat(chunks, received)));
    };
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };

    request.on('data', onData);
    request.on('end', onEnd);
    request.on('error', onError);
  });
}
