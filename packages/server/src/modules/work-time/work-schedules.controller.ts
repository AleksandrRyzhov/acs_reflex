import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Put, Req } from '@nestjs/common';
import {
  entityIdSchema,
  saveWorkScheduleSchema,
  type SaveWorkScheduleDto,
  type WorkScheduleItem,
  type WorkScheduleListItem,
} from '@reflex/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { RequirePermissions } from '../permissions/require-permissions.decorator';
import { WorkSchedulesService } from './work-schedules.service';

@Controller('work-schedules')
export class WorkSchedulesController {
  constructor(private readonly workSchedules: WorkSchedulesService) {}

  @Get()
  @RequirePermissions('workTime.view')
  list(): Promise<WorkScheduleListItem[]> {
    return this.workSchedules.list();
  }

  @Get(':id')
  @RequirePermissions('workTime.view')
  get(@Param('id', new ZodValidationPipe(entityIdSchema)) id: string): Promise<WorkScheduleItem> {
    return this.workSchedules.get(id);
  }

  @Post()
  @RequirePermissions('workTime.manage')
  create(
    @Body(new ZodValidationPipe(saveWorkScheduleSchema)) dto: SaveWorkScheduleDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<WorkScheduleItem> {
    return this.workSchedules.create(dto, request.user);
  }

  @Put(':id')
  @RequirePermissions('workTime.manage')
  update(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Body(new ZodValidationPipe(saveWorkScheduleSchema)) dto: SaveWorkScheduleDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<WorkScheduleItem> {
    return this.workSchedules.update(id, dto, request.user);
  }

  @Delete(':id')
  @RequirePermissions('workTime.manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.workSchedules.remove(id, request.user);
  }
}
