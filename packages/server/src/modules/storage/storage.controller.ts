import { Body, Controller, Get, Put, Req } from '@nestjs/common';
import { storageSettingsSchema, type StorageSettings, type StorageSettingsValues } from '@reflex/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { RequirePermissions } from '../permissions/require-permissions.decorator';
import { StorageSettingsService } from './storage-settings.service';

/** Сроки хранения (шаг 232, ADR-0047, п. 5): смотреть — `system.view`, менять — `system.storage`. */
@Controller('storage')
export class StorageController {
  constructor(private readonly settings: StorageSettingsService) {}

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
}
