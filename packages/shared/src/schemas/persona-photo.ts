import { z } from 'zod';

/** Предел размера файла фото. Проверяется при чтении тела — до разбора изображения. */
export const PHOTO_MAX_BYTES = 5 * 1024 * 1024;

/**
 * Предел числа пикселей по заголовку файла — защита от decompression bomb:
 * JPEG в 50 КБ с заголовком 30000×30000 развернулся бы в декодере превью
 * в гигабайты. 25 Мп с запасом покрывают снимок любого телефона.
 */
export const PHOTO_MAX_PIXELS = 25_000_000;

/** Меньшая сторона не короче — на меньшем изображении лица не различить. */
export const PHOTO_MIN_SIDE = 100;

/** Заявленный `Content-Type` загрузки. Сам тип файла сервер определяет по сигнатуре. */
export const PHOTO_ACCEPTED_TYPES = ['image/jpeg', 'image/png'] as const;

export type PhotoMimeType = (typeof PHOTO_ACCEPTED_TYPES)[number];

/** `GET /personas/:id/photo?variant=` — оригинал или превью. */
export const photoVariantQuerySchema = z.object({
  variant: z.enum(['full', 'thumb']).default('full'),
});

export type PhotoVariantQueryDto = z.infer<typeof photoVariantQuerySchema>;

/**
 * Фото сотрудника в деталях. URL содержат `?v=<sha256>`: новое фото — новый
 * URL, поэтому ответ кэшируется навсегда (`immutable`).
 */
export interface PersonaPhotoInfo {
  url: string;
  /** Превью; если его нет (не установлен `vips`), сервер отдаст по нему оригинал. */
  thumbUrl: string;
  width: number;
  height: number;
  uploadedAt: string;
}
