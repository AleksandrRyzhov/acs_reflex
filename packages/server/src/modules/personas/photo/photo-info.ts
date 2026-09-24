import type { PersonaPhotoInfo } from '@reflex/shared';
import type { PersonaPhoto } from '../../../../generated/prisma/client';

/**
 * URL фото с `?v=<sha256>`: новое фото — новый URL, поэтому ответ можно
 * кэшировать навсегда (`immutable`). Префикс `/api` — URL идёт прямо в `<img src>`.
 */
function photoUrl(personaId: string, sha256: string, variant: 'full' | 'thumb'): string {
  const variantParam = variant === 'thumb' ? 'variant=thumb&' : '';
  return `/api/personas/${personaId}/photo?${variantParam}v=${sha256}`;
}

export function toPersonaPhotoInfo(
  personaId: string,
  photo: Pick<PersonaPhoto, 'sha256' | 'width' | 'height' | 'uploadedAt'> | null,
): PersonaPhotoInfo | null {
  if (!photo) return null;
  return {
    url: photoUrl(personaId, photo.sha256, 'full'),
    thumbUrl: photoUrl(personaId, photo.sha256, 'thumb'),
    width: photo.width,
    height: photo.height,
    uploadedAt: photo.uploadedAt.toISOString(),
  };
}

export function photoThumbUrl(personaId: string, photo: Pick<PersonaPhoto, 'sha256'> | null): string | null {
  return photo ? photoUrl(personaId, photo.sha256, 'thumb') : null;
}
