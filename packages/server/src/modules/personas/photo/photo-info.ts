import {
  FACE_REJECT_REASONS,
  type FaceRejectReason,
  type PersonaPhotoInfo,
  type PhotoTerminalCheck,
  type PhotoTerminalVerdict,
} from '@reflex/shared';
import type { PersonaPhoto } from '../../../../generated/prisma/client';
import type { PersonaPhotoSummary } from '../personas.repository';

/**
 * URL фото с `?v=<sha256>`: новое фото — новый URL, поэтому ответ можно
 * кэшировать навсегда (`immutable`). Префикс `/api` — URL идёт прямо в `<img src>`.
 */
function photoUrl(personaId: string, sha256: string, variant: 'full' | 'thumb'): string {
  const variantParam = variant === 'thumb' ? 'variant=thumb&' : '';
  return `/api/personas/${personaId}/photo?${variantParam}v=${sha256}`;
}

export function toPersonaPhotoInfo(personaId: string, photo: PersonaPhotoSummary | null): PersonaPhotoInfo | null {
  if (!photo) return null;
  return {
    url: photoUrl(personaId, photo.sha256, 'full'),
    thumbUrl: photoUrl(personaId, photo.sha256, 'thumb'),
    width: photo.width,
    height: photo.height,
    uploadedAt: photo.uploadedAt.toISOString(),
    terminalCheck: toTerminalCheck(photo),
  };
}

/**
 * Строка БД → приговор для клиента. Согласованность полей держат CHECK
 * миграции (`persona_photos_rejection_details` и др.); здесь — только сужение
 * строковых колонок до union-типов.
 */
export function toTerminalCheck(photo: PersonaPhotoSummary): PhotoTerminalCheck {
  const verdict = photo.terminalVerdict as PhotoTerminalVerdict;
  if (verdict === 'unchecked' || photo.terminalCheckedAt === null) return { verdict: 'unchecked' };
  const checkedAt = photo.terminalCheckedAt.toISOString();
  if (verdict === 'accepted') return { verdict, checkedAt };
  return {
    verdict,
    checkedAt,
    reason: toRejectReason(photo.rejectReason),
    code: photo.rejectCode,
    deviceId: photo.rejectedByDeviceId,
    deviceName: photo.rejectedByDeviceName ?? '',
  };
}

export function toRejectReason(value: string | null): FaceRejectReason {
  return (FACE_REJECT_REASONS as readonly string[]).includes(value ?? '') ? (value as FaceRejectReason) : 'other';
}

/** Приговор для строки списка: `null` — фото нет. */
export function photoVerdict(photo: Pick<PersonaPhoto, 'terminalVerdict'> | null): PhotoTerminalVerdict | null {
  return photo ? (photo.terminalVerdict as PhotoTerminalVerdict) : null;
}

export function photoThumbUrl(personaId: string, photo: Pick<PersonaPhoto, 'sha256'> | null): string | null {
  return photo ? photoUrl(personaId, photo.sha256, 'thumb') : null;
}
