import { Injectable } from '@nestjs/common';
import type { PhotoMimeType } from '@reflex/shared';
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

/**
 * Метаданные фото (шаг 68). Сам файл — в PhotoStorage; одно фото на
 * сотрудника держит первичный ключ `persona_id`.
 */
@Injectable()
export class PersonaPhotosRepository {
  async findByPersona(db: PrismaLike, personaId: string): Promise<PersonaPhoto | null> {
    return db.personaPhoto.findUnique({ where: { personaId } });
  }

  /** Установить или заменить фото; `uploadedAt` — момент текущей загрузки. */
  async upsert(db: PrismaLike, personaId: string, data: PersonaPhotoInput): Promise<PersonaPhoto> {
    const values = { ...data, uploadedAt: new Date() };
    return db.personaPhoto.upsert({
      where: { personaId },
      create: { personaId, ...values },
      update: values,
    });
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
