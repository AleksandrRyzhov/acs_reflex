import { Injectable, Logger } from '@nestjs/common';
import { readFile } from 'node:fs/promises';
import type { BackupStatus } from '@reflex/shared';
import { z } from 'zod';
import { AppConfigService } from '../../config/app-config.service';

/** Файл пишет shell-скрипт: формат проверяется, чтобы опечатка в нём не роняла health. */
const statusFileSchema = z.object({
  lastAttemptAt: z.iso.datetime({ offset: true }).nullable(),
  lastSuccessAt: z.iso.datetime({ offset: true }).nullable(),
  ok: z.boolean(),
  file: z.string().nullable(),
  sizeBytes: z.number().int().nonnegative().nullable(),
  error: z.string().nullable(),
});

export type BackupStatusReading = { readonly configured: false } | { readonly configured: true; readonly status: BackupStatus | null };

/**
 * Состояние резервного копирования (шаг 83) — из файла, который пишет
 * `deploy/backup/reflex-backup.sh`. Читается на каждый запрос health и
 * раздела «Система»: файл крошечный и лежит в кэше страниц, записи нет.
 */
@Injectable()
export class BackupStatusService {
  private readonly logger = new Logger(BackupStatusService.name);
  /** О повреждённом файле — одна строка в лог, а не на каждый опрос health. */
  private warnedAbout: string | null = null;

  constructor(private readonly config: AppConfigService) {}

  async read(): Promise<BackupStatusReading> {
    const path = this.config.backupStatusFile;
    if (path === null) return { configured: false };

    let text: string;
    try {
      text = await readFile(path, 'utf8');
    } catch {
      // Файла нет: бэкап ни разу не запускался.
      return { configured: true, status: null };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = undefined;
    }
    const result = statusFileSchema.safeParse(parsed);
    if (!result.success) {
      if (this.warnedAbout !== text) {
        this.logger.warn(`Backup status file ${path} is malformed — treated as no backup`);
        this.warnedAbout = text;
      }
      return { configured: true, status: null };
    }
    return { configured: true, status: result.data };
  }
}
