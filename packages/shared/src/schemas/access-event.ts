import { z } from 'zod';
import { entityIdSchema } from './common';

/**
 * Кадр прохода — `GET /access-events/:deviceId/:serialNo/:time/photo` (шаг 102,
 * ADR-0017). Кадр находится по событию: устройство, номер события в журнале
 * терминала и время устройства в секундах Unix (`device_reported_at`, а если
 * его нет — `occurred_at`). Номер без времени не однозначен: после сброса
 * журнала терминала нумерация начинается заново.
 */
export const accessEventPhotoParamsSchema = z.object({
  deviceId: entityIdSchema,
  // ISAPI: serialNo 1…3 000 000 000.
  serialNo: z.string().regex(/^[1-9]\d{0,9}$/, 'Некорректный номер события'),
  time: z.string().regex(/^\d{1,11}$/, 'Некорректное время события'),
});

export type AccessEventPhotoParamsDto = z.infer<typeof accessEventPhotoParamsSchema>;
