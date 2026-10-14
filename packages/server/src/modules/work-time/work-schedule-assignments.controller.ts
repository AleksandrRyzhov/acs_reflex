import { Body, Controller, Delete, Get, Param, Put, Req } from '@nestjs/common';
import {
  dateOnlySchema,
  entityIdSchema,
  saveDepartmentWorkScheduleSchema,
  savePersonaWorkScheduleSchema,
  type SaveDepartmentWorkScheduleDto,
  type SavePersonaWorkScheduleDto,
  type WorkScheduleAssignments,
} from '@reflex/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { RequirePermissions } from '../permissions/require-permissions.decorator';
import { WorkScheduleAssignmentsService } from './work-schedule-assignments.service';

/**
 * Назначение графиков работы с даты (шаг 150) — маршруты у подразделения и
 * сотрудника, но в модуле рабочего времени: права `workTime.*`, а не
 * справочника и не сотрудников. Каждый ответ — история и что действует сегодня.
 */
@Controller()
export class WorkScheduleAssignmentsController {
  constructor(private readonly assignments: WorkScheduleAssignmentsService) {}

  @Get('departments/:id/work-schedules')
  @RequirePermissions('workTime.view')
  getForDepartment(@Param('id', new ZodValidationPipe(entityIdSchema)) id: string): Promise<WorkScheduleAssignments> {
    return this.assignments.getForDepartment(id);
  }

  @Put('departments/:id/work-schedules')
  @RequirePermissions('workTime.manage')
  saveForDepartment(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Body(new ZodValidationPipe(saveDepartmentWorkScheduleSchema)) dto: SaveDepartmentWorkScheduleDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<WorkScheduleAssignments> {
    return this.assignments.saveForDepartment(id, dto, request.user);
  }

  @Delete('departments/:id/work-schedules/:validFrom')
  @RequirePermissions('workTime.manage')
  removeForDepartment(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Param('validFrom', new ZodValidationPipe(dateOnlySchema)) validFrom: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<WorkScheduleAssignments> {
    return this.assignments.removeForDepartment(id, validFrom, request.user);
  }

  @Get('personas/:id/work-schedules')
  @RequirePermissions('workTime.view')
  getForPersona(@Param('id', new ZodValidationPipe(entityIdSchema)) id: string): Promise<WorkScheduleAssignments> {
    return this.assignments.getForPersona(id);
  }

  @Put('personas/:id/work-schedules')
  @RequirePermissions('workTime.manage')
  saveForPersona(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Body(new ZodValidationPipe(savePersonaWorkScheduleSchema)) dto: SavePersonaWorkScheduleDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<WorkScheduleAssignments> {
    return this.assignments.saveForPersona(id, dto, request.user);
  }

  @Delete('personas/:id/work-schedules/:validFrom')
  @RequirePermissions('workTime.manage')
  removeForPersona(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Param('validFrom', new ZodValidationPipe(dateOnlySchema)) validFrom: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<WorkScheduleAssignments> {
    return this.assignments.removeForPersona(id, validFrom, request.user);
  }
}
