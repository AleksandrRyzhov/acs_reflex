import { randomUUID } from 'node:crypto';
import { access, mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import type { PhotoMimeType } from '@reflex/shared';
import { AppConfigService } from '../../../config/app-config.service';
import { PHOTO_PREVIEW_GENERATOR, type PhotoPreviewGenerator } from './photo-preview';

const EXTENSIONS: Record<PhotoMimeType, string> = { 'image/jpeg': 'jpg', 'image/png': 'png' };

/** Where the original of photo `sha` lies, relative to the photo directory. */
export function photoRelativePath(sha: string, variant: { mime: PhotoMimeType } | 'thumb'): string {
  const name = variant === 'thumb' ? `${sha}.thumb.jpg` : `${sha}.${EXTENSIONS[variant.mime]}`;
  return `${sha.slice(0, 2)}/${name}`;
}

/** Every derived face of a photo starts with this — whatever profile made it. */
const TERMINAL_FACE_INFIX = '.terminal.';

/**
 * Where the JPEG for terminals derived from photo `sha` lies (step 114;
 * stage2 plan, «Фото для терминала»), relative to the photo directory — next
 * to the original, so `remove()` finds it.
 *
 * The face profile version is in the name: a file made by an older profile is
 * not the file of the current one, and after raising the version the sync
 * derives anew instead of sending the old JPEG under the new key. The device
 * sync makes these files; this module only knows where they lie.
 */
export function terminalFaceRelativePath(sha: string, faceProfileVersion: number): string {
  return `${sha.slice(0, 2)}/${sha}${TERMINAL_FACE_INFIX}v${faceProfileVersion}.jpg`;
}

/**
 * Файлы фото на диске, по содержимому (content-addressable, ADR-0010):
 *
 * ```
 * <dir>/<sha[0..2]>/<sha>.<jpg|png>        оригинал
 * <dir>/<sha[0..2]>/<sha>.thumb.jpg        превью
 * <dir>/<sha[0..2]>/<sha>.terminal.vN.jpg  лицо для терминалов (шаг 114)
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
    return photoRelativePath(sha, variant);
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
    // Временный файл рядом — оборванная запись не оставит полфайла под именем превью.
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

  /** Удаляет все файлы фото — см. `removePhotoFiles`. */
  async remove(sha: string): Promise<void> {
    await removePhotoFiles(this.root, sha);
  }
}

/**
 * Удаляет оригинал (любого из типов), превью и лица для терминалов (step 114:
 * every profile version, and an unfinished temp file too — the directory is
 * listed, not guessed); отсутствующий файл — не ошибка.
 *
 * Отдельной функцией, без генератора превью: файл освобождает и синхронизация
 * устройств (PhotoFiles), которой превью делать незачем.
 */
export async function removePhotoFiles(root: string, sha: string): Promise<void> {
  const paths = [
    join(root, photoRelativePath(sha, { mime: 'image/jpeg' })),
    join(root, photoRelativePath(sha, { mime: 'image/png' })),
    join(root, photoRelativePath(sha, 'thumb')),
    ...(await terminalFaces(root, sha)),
  ];
  // rm с force игнорирует именно ENOENT; остальные ошибки (права, занятый файл) всплывают.
  await Promise.all(paths.map((path) => rm(path, { force: true })));
}

/** Terminal faces of photo `sha` on disk, absolute paths. A missing directory has none. */
async function terminalFaces(root: string, sha: string): Promise<string[]> {
  const dir = join(root, sha.slice(0, 2));
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  return names.filter((name) => name.startsWith(`${sha}${TERMINAL_FACE_INFIX}`)).map((name) => join(dir, name));
}
