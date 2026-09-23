import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import {
  entityIdSchema,
  saveScheduleSchema,
  type SaveScheduleDto,
  type ScheduleDetail,
  type ScheduleListItem,
} from '@reflex/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { CsrfGuard } from '../auth/csrf.guard';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { SessionGuard } from '../auth/session.guard';
import { PermissionsGuard } from '../permissions/permissions.guard';
import { RequirePermissions } from '../permissions/require-permissions.decorator';
import { SchedulesService } from './schedules.service';

@Controller('schedules')
export class SchedulesController {
  constructor(private readonly schedules: SchedulesService) {}

  @Get()
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('schedules.view')
  list(): Promise<ScheduleListItem[]> {
    return this.schedules.list();
  }

  @Get(':id')
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('schedules.view')
  get(@Param('id', new ZodValidationPipe(entityIdSchema)) id: string): Promise<ScheduleDetail> {
    return this.schedules.get(id);
  }

  @Post()
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('schedules.manage')
  create(
    @Body(new ZodValidationPipe(saveScheduleSchema)) dto: SaveScheduleDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<ScheduleDetail> {
    return this.schedules.create(dto, request.user);
  }

  @Put(':id')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('schedules.manage')
  update(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Body(new ZodValidationPipe(saveScheduleSchema)) dto: SaveScheduleDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<ScheduleDetail> {
    return this.schedules.update(id, dto, request.user);
  }

  @Delete(':id')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('schedules.manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.schedules.remove(id, request.user);
  }
}
