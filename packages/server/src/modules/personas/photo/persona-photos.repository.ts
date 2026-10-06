import { Injectable } from '@nestjs/common';
import type { FaceDiscardReason, FaceRejectReason, PhotoMimeType } from '@reflex/shared';
import type { PersonaPhoto } from '../../../../generated/prisma/client';
import type { PrismaLike } from '../../../database/transaction.types';

export interface PersonaPhotoInput {
  sha256: string;
  mimeType: PhotoMimeType;
  sizeBytes: number;
  width: number;
  height: number;
  hasPreview: boolean;
}

/** Отказ терминала по фото — что и кто (снимок имени устройства, как у событий). */
export interface PhotoRejection {
  reason: FaceRejectReason;
  code: string | null;
  deviceId: string;
  deviceName: string;
  at: Date;
}

/** Приговор `unchecked`: так стоит у нового файла, пока его не получил ни один терминал. */
const UNCHECKED = {
  terminalVerdict: 'unchecked',
  terminalCheckedAt: null,
  rejectReason: null,
  rejectCode: null,
  rejectedByDeviceId: null,
  rejectedByDeviceName: null,
} as const;

/**
 * Метаданные фото (шаг 68). Сам файл — в PhotoStorage; одно фото на
 * сотрудника держит первичный ключ `persona_id`.
 */
@Injectable()
export class PersonaPhotosRepository {
  async findByPersona(db: PrismaLike, personaId: string): Promise<PersonaPhoto | null> {
    return db.personaPhoto.findUnique({ where: { personaId } });
  }

  /**
   * Установить или заменить фото; `uploadedAt` — момент текущей загрузки.
   * `newFile` — файл другой (иной sha): приговор терминала относился к
   * прежнему и сбрасывается. Тот же файл с новым превью приговор сохраняет.
   */
  async upsert(db: PrismaLike, personaId: string, data: PersonaPhotoInput, newFile: boolean): Promise<PersonaPhoto> {
    const values = { ...data, uploadedAt: new Date() };
    return db.personaPhoto.upsert({
      where: { personaId },
      create: { personaId, ...values },
      update: newFile ? { ...values, ...UNCHECKED } : values,
    });
  }

  /**
   * Терминал записал лицо из этого файла. Только из `unchecked`: отказ другого
   * терминала остаётся — фото, которое один терминал не принял, для прохода по
   * лицу не годится. По `sha256`: фото, заменённое после отправки, не трогается.
   * Число обновлённых строк — 0 или 1.
   */
  async markAccepted(db: PrismaLike, personaId: string, sha256: string, at: Date): Promise<number> {
    const { count } = await db.personaPhoto.updateMany({
      where: { personaId, sha256, terminalVerdict: 'unchecked' },
      data: { terminalVerdict: 'accepted', terminalCheckedAt: at },
    });
    return count;
  }

  /**
   * Терминал отказал этому файлу. `true` — приговор стал `rejected` сейчас;
   * `false` — фото уже было отклонено (другим терминалом, прошлым раундом) или
   * заменено после отправки: писать событие второй раз не о чем.
   */
  async markRejected(db: PrismaLike, personaId: string, sha256: string, rejection: PhotoRejection): Promise<boolean> {
    const { count } = await db.personaPhoto.updateMany({
      where: { personaId, sha256, terminalVerdict: { not: 'rejected' } },
      data: {
        terminalVerdict: 'rejected',
        terminalCheckedAt: rejection.at,
        rejectReason: rejection.reason,
        rejectCode: rejection.code,
        rejectedByDeviceId: rejection.deviceId,
        rejectedByDeviceName: rejection.deviceName,
      },
    });
    return count > 0;
  }

  /**
   * Терминал явно отказал этому файлу — фото удаляется, причина остаётся в
   * `persona_photo_discards`. По `sha256`: фото, заменённое после отправки, не
   * трогается. `true` — удалили сейчас; `false` — фото уже нет или оно другое
   * (повторный отказ того же файла другим терминалом ничего не пишет).
   */
  async discard(
    db: PrismaLike,
    personaId: string,
    sha256: string,
    rejection: PhotoRejection & { reason: FaceDiscardReason },
  ): Promise<boolean> {
    const { count } = await db.personaPhoto.deleteMany({ where: { personaId, sha256 } });
    if (count === 0) return false;
    const values = {
      reason: rejection.reason,
      code: rejection.code,
      deviceId: rejection.deviceId,
      deviceName: rejection.deviceName,
      discardedAt: rejection.at,
    };
    await db.personaPhotoDiscard.upsert({ where: { personaId }, create: { personaId, ...values }, update: values });
    return true;
  }

  /** Новое фото загружено — прежняя причина удаления больше не в силе. */
  async deleteDiscard(db: PrismaLike, personaId: string): Promise<void> {
    await db.personaPhotoDiscard.deleteMany({ where: { personaId } });
  }

  /** Удаляет фото сотрудника; `true`, если оно было. */
  async deleteForPersona(db: PrismaLike, personaId: string): Promise<boolean> {
    const { count } = await db.personaPhoto.deleteMany({ where: { personaId } });
    return count > 0;
  }

  /**
   * Сколько строк ссылается на файл. Без фильтра `deletedAt` — осознанно:
   * фото мягко удалённого сотрудника тоже живое, он может вернуться (шаг 78).
   */
  async countBySha(db: PrismaLike, sha256: string): Promise<number> {
    return db.personaPhoto.count({ where: { sha256 } });
  }
}
