import { Body, Controller, Get, HttpCode, HttpStatus, Post, Put, Req } from '@nestjs/common';
import {
  storageSettingsSchema,
  type StorageOverview,
  type StoragePreview,
  type StorageSettings,
  type StorageSettingsValues,
} from '@reflex/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { RequirePermissions } from '../permissions/require-permissions.decorator';
import { StorageSettingsService } from './storage-settings.service';
import { StorageUsageService } from './storage-usage.service';

/**
 * Хранение данных (шаги 232–233, ADR-0047, п. 4, 5, 20): смотреть — `system.view`,
 * менять сроки и смотреть, что удалит новый срок, — `system.storage`.
 */
@Controller('storage')
export class StorageController {
  constructor(
    private readonly settings: StorageSettingsService,
    private readonly usage: StorageUsageService,
  ) {}

  /** Сроки, карта памяти, база и журнал, файлы по хранилищам. */
  @Get()
  @RequirePermissions('system.view')
  overview(): Promise<StorageOverview> {
    return this.usage.overview(this.settings.view());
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
   * Что удалят новые сроки, до «Сохранить» (ADR-0047, п. 4). Ничего не меняет:
   * сервер подтверждения не требует, предпросмотр — для человека.
   */
  @Post('settings/preview')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('system.storage')
  preview(@Body(new ZodValidationPipe(storageSettingsSchema)) dto: StorageSettingsValues): Promise<StoragePreview> {
    return this.usage.preview(this.settings.current(), dto);
  }
}
