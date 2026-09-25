import { Body, Controller, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { bulkPreviewRequestSchema, type BulkPreview, type BulkPreviewDto } from '@reflex/shared';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import { CsrfGuard } from '../../auth/csrf.guard';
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
}
