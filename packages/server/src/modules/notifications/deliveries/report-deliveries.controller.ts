import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Put, Req } from '@nestjs/common';
import {
  entityIdSchema,
  saveReportDeliverySchema,
  setReportDeliveryEnabledSchema,
  type ReportDeliveryItem,
  type SaveReportDeliveryDto,
  type SetReportDeliveryEnabledDto,
} from '@reflex/shared';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import type { AuthenticatedRequest } from '../../auth/session.guard';
import { RequirePermissions } from '../../permissions/require-permissions.decorator';
import { ReportDeliveriesService } from './report-deliveries.service';

// Отчёты по расписанию (шаг 166). Права владельца на сам отчёт проверяет планировщик в момент запуска.
// Изменения и «Отправить сейчас» закрыты в ограниченном режиме лицензии (ADR-0032, п. 9):
// @AllowInRestrictedMode не ставится; плановые запуски в нём идут.
@Controller('report-deliveries')
export class ReportDeliveriesController {
  constructor(private readonly deliveries: ReportDeliveriesService) {}

  @Get()
  @RequirePermissions('notifications.view')
  list(): Promise<ReportDeliveryItem[]> {
    return this.deliveries.list();
  }

  @Post()
  @RequirePermissions('notifications.manage')
  create(
    @Body(new ZodValidationPipe(saveReportDeliverySchema)) dto: SaveReportDeliveryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<ReportDeliveryItem> {
    return this.deliveries.create(dto, request.user);
  }

  @Put(':id')
  @RequirePermissions('notifications.manage')
  update(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Body(new ZodValidationPipe(saveReportDeliverySchema)) dto: SaveReportDeliveryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<ReportDeliveryItem> {
    return this.deliveries.update(id, dto, request.user);
  }

  @Put(':id/enabled')
  @RequirePermissions('notifications.manage')
  setEnabled(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Body(new ZodValidationPipe(setReportDeliveryEnabledSchema)) dto: SetReportDeliveryEnabledDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<ReportDeliveryItem> {
    return this.deliveries.setEnabled(id, dto.enabled, request.user);
  }

  /** «Отправить сейчас» — в очередь планировщика; итог — в журнале отправки. */
  @Post(':id/run')
  @RequirePermissions('notifications.manage')
  @HttpCode(HttpStatus.ACCEPTED)
  run(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.deliveries.runNow(id, request.user);
  }

  @Delete(':id')
  @RequirePermissions('notifications.manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.deliveries.remove(id, request.user);
  }
}
