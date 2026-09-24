import { randomUUID } from 'node:crypto';
import { access, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import type { PhotoMimeType } from '@reflex/shared';
import { AppConfigService } from '../../../config/app-config.service';
import { PHOTO_PREVIEW_GENERATOR, type PhotoPreviewGenerator } from './photo-preview';

const EXTENSIONS: Record<PhotoMimeType, string> = { 'image/jpeg': 'jpg', 'image/png': 'png' };

/**
 * Файлы фото на диске, по содержимому (content-addressable, ADR-0010):
 *
 * ```
 * <dir>/<sha[0..2]>/<sha>.<jpg|png>     оригинал
 * <dir>/<sha[0..2]>/<sha>.thumb.jpg     превью
 * ```
 *
 * Подкаталог по первым двум символам — чтобы в одном каталоге не копились
 * тысячи файлов. Имя из sha256 — один и тот же файл, загруженный дважды,
 * пишется на SD один раз.
 *
 * С БД не работает: какие файлы кому принадлежат, решает PersonaPhotosService.
 */
@Injectable()
export class PhotoStorage {
  private readonly root: string;

  constructor(
    config: AppConfigService,
    @Inject(PHOTO_PREVIEW_GENERATOR) private readonly preview: PhotoPreviewGenerator,
  ) {
    this.root = config.photoStorageDir;
  }

  /** Путь относительно каталога фото — для `X-Accel-Redirect`. */
  relativePath(sha: string, variant: { mime: PhotoMimeType } | 'thumb'): string {
    const name = variant === 'thumb' ? `${sha}.thumb.jpg` : `${sha}.${EXTENSIONS[variant.mime]}`;
    return `${sha.slice(0, 2)}/${name}`;
  }

  absolutePath(sha: string, variant: { mime: PhotoMimeType } | 'thumb'): string {
    return join(this.root, this.relativePath(sha, variant));
  }

  async exists(sha: string, variant: { mime: PhotoMimeType } | 'thumb'): Promise<boolean> {
    try {
      await access(this.absolutePath(sha, variant));
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Записывает оригинал, если его ещё нет, и делает превью, если его ещё нет.
   * Возвращает, есть ли превью после этого.
   */
  async save(sha: string, mime: PhotoMimeType, bytes: Uint8Array): Promise<{ hasPreview: boolean }> {
    await this.ensureOriginal(sha, mime, bytes);
    return { hasPreview: await this.ensurePreview(sha, mime) };
  }

  /**
   * Тот же sha — тот же файл: существующий не переписывается. Новый пишется
   * во временный файл рядом и переименовывается — rename атомарен, и
   * оборванная запись не оставит полфайла под правильным именем.
   */
  async ensureOriginal(sha: string, mime: PhotoMimeType, bytes: Uint8Array): Promise<void> {
    if (await this.exists(sha, { mime })) return;
    const target = this.absolutePath(sha, { mime });
    await mkdir(join(this.root, sha.slice(0, 2)), { recursive: true });
    const temp = `${target}.${randomUUID()}.tmp`;
    try {
      await writeFile(temp, bytes);
      await rename(temp, target);
    } catch (error) {
      await rm(temp, { force: true });
      throw error;
    }
  }

  private async ensurePreview(sha: string, mime: PhotoMimeType): Promise<boolean> {
    if (await this.exists(sha, 'thumb')) return true;
    const target = this.absolutePath(sha, 'thumb');
    // Расширение .jpg в конце: по нему vips выбирает формат вывода.
    const temp = `${target}.${randomUUID()}.tmp.jpg`;
    try {
      if (!(await this.preview.generate(this.absolutePath(sha, { mime }), temp))) return false;
      await rename(temp, target);
      return true;
    } catch {
      // Превью — не обязательная часть фото: сбой переименования не валит загрузку.
      return false;
    } finally {
      await rm(temp, { force: true });
    }
  }

  /** Удаляет оригинал (любого из типов) и превью; отсутствующий файл — не ошибка. */
  async remove(sha: string): Promise<void> {
    const paths = [
      this.absolutePath(sha, { mime: 'image/jpeg' }),
      this.absolutePath(sha, { mime: 'image/png' }),
      this.absolutePath(sha, 'thumb'),
    ];
    // rm с force игнорирует именно ENOENT; остальные ошибки (права, занятый файл) всплывают.
    await Promise.all(paths.map((path) => rm(path, { force: true })));
  }
}
