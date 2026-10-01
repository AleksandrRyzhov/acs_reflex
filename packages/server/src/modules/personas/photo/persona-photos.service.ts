import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  AppException,
  PHOTO_MAX_PIXELS,
  PHOTO_MIN_SIDE,
  personaFullName,
  type PersonaPhotoInfo,
  type PhotoMimeType,
} from '@reflex/shared';
import type { PersonaPhoto, User } from '../../../../generated/prisma/client';
import { ADVISORY_LOCKS, takeAdvisoryLockFor } from '../../../common/database/advisory-locks';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../../common/events/outbox-poker';
import { withDomainEvents } from '../../../common/events/with-domain-events';
import { PrismaService } from '../../../database/prisma.service';
import { AuditWriter } from '../../audit/audit.writer';
import { PersonaHistoryWriter } from '../history/persona-history.writer';
import { PersonasRepository } from '../personas.repository';
import { probeImage } from './image-probe';
import { PersonaPhotosRepository } from './persona-photos.repository';
import { toPersonaPhotoInfo } from './photo-info';
import { PhotoStorage } from './photo-storage';

/** Что отдавать на `GET /personas/:id/photo` — заголовки собирает контроллер. */
export interface PhotoFile {
  sha256: string;
  contentType: PhotoMimeType;
  /** Относительно каталога фото — для `X-Accel-Redirect`. */
  relativePath: string;
  absolutePath: string;
}

/**
 * Фото сотрудника (шаг 68, ADR-0010).
 *
 * Порядок загрузки: проверка → файл на диск → транзакция → после коммита
 * удаление файла, на который больше никто не ссылается. Файл раньше БД:
 * строка, указывающая на отсутствующий файл, — поломка; файл без строки
 * (транзакция упала) — лишние килобайты.
 */
@Injectable()
export class PersonaPhotosService {
  private readonly logger = new Logger(PersonaPhotosService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly personas: PersonasRepository,
    private readonly photos: PersonaPhotosRepository,
    private readonly storage: PhotoStorage,
    private readonly audit: AuditWriter,
    private readonly history: PersonaHistoryWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
  ) {}

  /** `bytes` — уже прочитанное тело с проверенным заявленным Content-Type (контроллер). */
  async upload(personaId: string, bytes: Uint8Array, actor: User): Promise<PersonaPhotoInfo> {
    const image = probeImage(bytes);
    if (!image) throw new AppException('photo.invalidImage');
    // Размеры — из заголовка, до любого декодирования: это и есть защита от бомбы.
    if (image.width * image.height > PHOTO_MAX_PIXELS) {
      throw new AppException('photo.tooManyPixels', { maxMegapixels: PHOTO_MAX_PIXELS / 1_000_000 });
    }
    if (Math.min(image.width, image.height) < PHOTO_MIN_SIDE) {
      throw new AppException('photo.tooSmall', { minSide: PHOTO_MIN_SIDE });
    }

    // Дешёвая проверка до записи на диск: запрос на несуществующего
    // сотрудника не должен оставлять файл. Окончательная — lockById ниже.
    if (!(await this.personas.findActivePhoto(this.prisma, personaId))) throw new AppException('common.notFound');

    const sha256 = createHash('sha256').update(bytes).digest('hex');
    // Файл и превью — до транзакции: внутри неё только БД (_PATTERNS.md).
    let { hasPreview } = await this.storage.save(sha256, image.mime, bytes);

    const { previous, saved } = await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      const persona = (await this.personas.lockById(tx, personaId))
        ? await this.personas.findById(tx, personaId)
        : null;
      if (!persona) throw new AppException('common.notFound');

      // Тот же файл мог удалить параллельный releaseFile: его строка ушла, а наша
      // ещё не записана. Под блокировкой по sha проверяем, что файл на месте, —
      // в редкой гонке пишем его заново (байты уже в памяти).
      await takeAdvisoryLockFor(tx, ADVISORY_LOCKS.photoFile, sha256);
      if (!(await this.storage.exists(sha256, { mime: image.mime }))) {
        await this.storage.ensureOriginal(sha256, image.mime, bytes);
        hasPreview = await this.storage.exists(sha256, 'thumb');
      }

      const previous = await this.photos.findByPersona(tx, personaId);
      // Тот же файл повторно — фото не изменилось: ни записи, ни события.
      if (previous?.sha256 === sha256 && previous.hasPreview === hasPreview) {
        return { result: { previous: null, saved: previous } };
      }

      const saved = await this.photos.upsert(
        tx,
        personaId,
        { sha256, mimeType: image.mime, sizeBytes: bytes.length, width: image.width, height: image.height, hasPreview },
        previous?.sha256 !== sha256,
      );

      // Смена одного hasPreview — не смена фото: ни события, ни истории.
      if (previous?.sha256 !== sha256) {
        const fio = personaFullName(persona);
        await this.audit.write(tx, {
          type: 'persona.photoChanged',
          actor,
          target: { persona: { id: personaId, fio } },
          params: { fio },
        });
        // Без identifierValue: sha файла оператору ничего не скажет.
        await this.history.write(tx, { personaId, type: 'persona.photoChanged', actor });
      }

      return { result: { previous, saved } };
    });

    if (previous && previous.sha256 !== sha256) await this.releaseFile(previous.sha256);
    return toPersonaPhotoInfo(personaId, saved)!;
  }

  /** Удаление фото: нет фото — ничего не делаем и событие не пишем. */
  async remove(personaId: string, actor: User): Promise<void> {
    const removed = await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      const persona = (await this.personas.lockById(tx, personaId))
        ? await this.personas.findById(tx, personaId)
        : null;
      if (!persona) throw new AppException('common.notFound');

      const photo = await this.photos.findByPersona(tx, personaId);
      if (!photo) return { result: null };
      await this.photos.deleteForPersona(tx, personaId);

      const fio = personaFullName(persona);
      await this.audit.write(tx, {
        type: 'persona.photoChanged',
        actor,
        target: { persona: { id: personaId, fio } },
        params: { fio },
      });
      await this.history.write(tx, { personaId, type: 'persona.photoChanged', actor });

      return { result: photo };
    });

    if (removed) await this.releaseFile(removed.sha256);
  }

  /** Файл для отдачи. Сотрудник удалён или фото нет — 404; превью нет — оригинал. */
  async file(personaId: string, variant: 'full' | 'thumb'): Promise<PhotoFile> {
    const found = await this.personas.findActivePhoto(this.prisma, personaId);
    const photo = found?.photo;
    if (!photo) throw new AppException('common.notFound');

    const mime = photo.mimeType as PhotoMimeType;
    if (variant === 'thumb' && photo.hasPreview) {
      // Превью всегда JPEG — его делает vips с выводом в .jpg, какой бы ни была исходная картинка.
      return this.describe(photo, 'image/jpeg', 'thumb');
    }
    return this.describe(photo, mime, { mime });
  }

  private describe(
    photo: PersonaPhoto,
    contentType: PhotoMimeType,
    variant: { mime: PhotoMimeType } | 'thumb',
  ): PhotoFile {
    return {
      sha256: photo.sha256,
      contentType,
      relativePath: this.storage.relativePath(photo.sha256, variant),
      absolutePath: this.storage.absolutePath(photo.sha256, variant),
    };
  }

  /**
   * После коммита: удалить файлы, если на sha больше не ссылается ни одна
   * строка (включая фото мягко удалённых сотрудников). Под той же блокировкой
   * по sha, что и загрузка: иначе параллельная загрузка того же файла другому
   * сотруднику получила бы строку на удалённый файл.
   *
   * Отдельная транзакция без аудита — поэтому `$transaction`, а не
   * withDomainEvents. Ошибка удаления — в лог, не в ответ: фото уже сохранено,
   * лишний файл на диске — не поломка.
   */
  private async releaseFile(sha256: string): Promise<void> {
    try {
      await this.prisma.$transaction(async (tx) => {
        await takeAdvisoryLockFor(tx, ADVISORY_LOCKS.photoFile, sha256);
        if ((await this.photos.countBySha(tx, sha256)) > 0) return;
        await this.storage.remove(sha256);
      });
    } catch (error) {
      this.logger.error(
        `Не удалось удалить файл фото ${sha256}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
