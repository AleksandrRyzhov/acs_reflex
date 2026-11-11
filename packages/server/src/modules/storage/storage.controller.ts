import { Body, Controller, Get, HttpCode, HttpStatus, Post, Put, Req } from '@nestjs/common';
import {
  archiveStartSchema,
  restoreStartSchema,
  storageSettingsSchema,
  type ArchiveJob,
  type ArchiveStartDto,
  type RestoreStartDto,
  type StorageFilesOverview,
  type StorageOverview,
  type StoragePreview,
  type StorageSettings,
  type StorageSettingsValues,
} from '@reflex/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { RequirePermissions } from '../permissions/require-permissions.decorator';
import { EventsArchiveJobs } from './events-archive-jobs';
import { StorageSettingsService } from './storage-settings.service';
import { StorageUsageService } from './storage-usage.service';

/**
 * Хранение данных (шаги 232–233, 235, ADR-0047, п. 4, 5, 14, 20): смотреть —
 * `system.view`, менять сроки, смотреть, что удалит новый срок, и переносить
 * месяцы журнала в архив и обратно — `system.storage`.
 */
@Controller('storage')
export class StorageController {
  constructor(
    private readonly settings: StorageSettingsService,
    private readonly usage: StorageUsageService,
    private readonly jobs: EventsArchiveJobs,
  ) {}

  /** Сроки, карта памяти, база, журнал и архив, последняя задача переноса — без обхода папок (шаг 244). */
  @Get()
  @RequirePermissions('system.view')
  overview(): Promise<StorageOverview> {
    return this.usage.overview(this.settings.view(), this.jobs.job());
  }

  /** Файлы хранилищ и скорость роста — медленная часть обзора (шаг 244): обход папок дней. */
  @Get('files')
  @RequirePermissions('system.view')
  files(): Promise<StorageFilesOverview> {
    return this.usage.filesOverview(this.settings.current());
  }

  @Get('settings')
  @RequirePermissions('system.view')
  get(): StorageSettings {
    return this.settings.view();
  }

  @Put('settings')
  @RequirePermissions('system.storage')
  update(
    @Body(new ZodValidationPipe(storageSettingsSchema)) dto: StorageSettingsValues,
    @Req() request: AuthenticatedRequest,
  ): Promise<StorageSettings> {
    return this.settings.update(dto, request.user);
  }

  /**
   * Что удалят новые сроки и что унёс бы автоархив, до «Сохранить» (ADR-0047,
   * п. 4). Ничего не меняет: сервер подтверждения не требует, предпросмотр — для человека.
   */
  @Post('settings/preview')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('system.storage')
  preview(@Body(new ZodValidationPipe(storageSettingsSchema)) dto: StorageSettingsValues): Promise<StoragePreview> {
    return this.usage.preview(this.settings.current(), dto);
  }

  /** Перенести в архив месяцы до `before`; задача идёт в фоне — ответ `202` с её состоянием. */
  @Post('events-archive/archive')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions('system.storage')
  archive(
    @Body(new ZodValidationPipe(archiveStartSchema)) dto: ArchiveStartDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<ArchiveJob> {
    return this.jobs.start({ kind: 'archive', before: dto.before }, request.user);
  }

  /** Вернуть из архива месяцы с `from`; задача идёт в фоне — ответ `202`. */
  @Post('events-archive/restore')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions('system.storage')
  restore(
    @Body(new ZodValidationPipe(restoreStartSchema)) dto: RestoreStartDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<ArchiveJob> {
    return this.jobs.start({ kind: 'restore', from: dto.from }, request.user);
  }

  /** Последняя задача переноса или возврата; `null` — с запуска сервера задач не было. */
  @Get('events-archive/job')
  @RequirePermissions('system.view')
  job(): ArchiveJob | null {
    return this.jobs.job();
  }
}
