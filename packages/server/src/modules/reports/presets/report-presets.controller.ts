import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Put, Req } from '@nestjs/common';
import {
  entityIdSchema,
  saveReportPresetSchema,
  type ReportPreset,
  type SaveReportPresetDto,
} from '@reflex/shared';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import type { AuthenticatedRequest } from '../../auth/session.guard';
import { RequirePermissions } from '../../permissions/require-permissions.decorator';
import { ReportPresetsService } from './report-presets.service';

/**
 * «Мои отчёты» (шаг 147): все маршруты — под `reports.view`, право на сам
 * отчёт сервис проверяет при сохранении. Набор виден только владельцу.
 */
@Controller('report-presets')
export class ReportPresetsController {
  constructor(private readonly presets: ReportPresetsService) {}

  @Get()
  @RequirePermissions('reports.view')
  list(@Req() request: AuthenticatedRequest): Promise<ReportPreset[]> {
    return this.presets.list(request.user);
  }

  /** Чужой набор — 404, как несуществующий: не подтверждаем, что он есть. */
  @Get(':id')
  @RequirePermissions('reports.view')
  get(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<ReportPreset> {
    return this.presets.get(id, request.user);
  }

  @Post()
  @RequirePermissions('reports.view')
  create(
    @Body(new ZodValidationPipe(saveReportPresetSchema)) dto: SaveReportPresetDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<ReportPreset> {
    return this.presets.create(dto, request.user);
  }

  @Put(':id')
  @RequirePermissions('reports.view')
  update(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Body(new ZodValidationPipe(saveReportPresetSchema)) dto: SaveReportPresetDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<ReportPreset> {
    return this.presets.update(id, dto, request.user);
  }

  @Delete(':id')
  @RequirePermissions('reports.view')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.presets.remove(id, request.user);
  }
}
