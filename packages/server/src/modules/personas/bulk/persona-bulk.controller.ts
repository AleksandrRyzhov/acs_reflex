import { Body, Controller, HttpCode, HttpStatus, Post, Req, UseGuards } from '@nestjs/common';
import {
  bulkDeleteRequestSchema,
  bulkPreviewRequestSchema,
  bulkUpdateRequestSchema,
  type BulkApplyResult,
  type BulkDeleteDto,
  type BulkPreview,
  type BulkPreviewDto,
  type BulkUpdateDto,
} from '@reflex/shared';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import { CsrfGuard } from '../../auth/csrf.guard';
import type { AuthenticatedRequest } from '../../auth/session.guard';
import { SessionGuard } from '../../auth/session.guard';
import { PermissionsGuard } from '../../permissions/permissions.guard';
import { RequirePermissions } from '../../permissions/require-permissions.decorator';
import { PersonaBulkService } from './persona-bulk.service';

@Controller('personas/bulk')
export class PersonaBulkController {
  constructor(private readonly bulk: PersonaBulkService) {}

  /**
   * POST, а не GET: условия — вложенная структура, в строке запроса её
   * пришлось бы кодировать. 200, а не 201: ничего не создаётся.
   * Удаление в предпросмотре — под тем же `personas.bulk`: предпросмотр
   * ничего не меняет, право на удаление проверит применение (шаг 76).
   */
  @Post('preview')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('personas.bulk')
  @HttpCode(HttpStatus.OK)
  preview(@Body(new ZodValidationPipe(bulkPreviewRequestSchema)) dto: BulkPreviewDto): Promise<BulkPreview> {
    return this.bulk.preview(dto);
  }

  @Post('update')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('personas.bulk')
  @HttpCode(HttpStatus.OK)
  update(
    @Body(new ZodValidationPipe(bulkUpdateRequestSchema)) dto: BulkUpdateDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<BulkApplyResult> {
    return this.bulk.applyUpdate(dto, request.user);
  }

  /**
   * Отдельный эндпоинт, а не вид операции в `update`: оба права читаются
   * из декоратора («И»), а не прячутся в `if` сервиса — на этом держится
   * матричный тест прав (шаг 79).
   */
  @Post('delete')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('personas.bulk', 'personas.delete')
  @HttpCode(HttpStatus.OK)
  remove(
    @Body(new ZodValidationPipe(bulkDeleteRequestSchema)) dto: BulkDeleteDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<BulkApplyResult> {
    return this.bulk.applyDelete(dto, request.user);
  }
}
