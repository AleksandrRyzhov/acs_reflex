import { Injectable, Logger } from '@nestjs/common';
import { ADVISORY_LOCKS, takeAdvisoryLockFor } from '../../../common/database/advisory-locks';
import { AppConfigService } from '../../../config/app-config.service';
import { PrismaService } from '../../../database/prisma.service';
import { PersonaPhotosRepository } from './persona-photos.repository';
import { removePhotoFiles } from './photo-storage';

/**
 * Удаление файла фото, на который больше никто не ссылается. Зовут после
 * коммита: загрузка и удаление фото оператором (PersonaPhotosService) и
 * удаление фото после отказа терминала (PhotoVerdicts) — поэтому отдельный
 * класс без генератора превью: модуль устройств подключает его провайдером.
 */
@Injectable()
export class PhotoFiles {
  private readonly logger = new Logger(PhotoFiles.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly photos: PersonaPhotosRepository,
    private readonly config: AppConfigService,
  ) {}

  /**
   * Удалить файлы, если на sha больше не ссылается ни одна строка (включая
   * фото мягко удалённых сотрудников). Под той же блокировкой по sha, что и
   * загрузка: иначе параллельная загрузка того же файла другому сотруднику
   * получила бы строку на удалённый файл.
   *
   * Отдельная транзакция без аудита — поэтому `$transaction`, а не
   * withDomainEvents. Ошибка удаления — в лог, не в ответ: строка уже
   * изменена, лишний файл на диске — не поломка.
   */
  async release(sha256: string): Promise<void> {
    try {
      await this.prisma.$transaction(async (tx) => {
        await takeAdvisoryLockFor(tx, ADVISORY_LOCKS.photoFile, sha256);
        if ((await this.photos.countBySha(tx, sha256)) > 0) return;
        await removePhotoFiles(this.config.photoStorageDir, sha256);
      });
    } catch (error) {
      this.logger.error(
        `Не удалось удалить файл фото ${sha256}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
