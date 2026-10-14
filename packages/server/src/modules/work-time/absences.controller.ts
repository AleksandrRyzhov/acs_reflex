import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Put, Query, Req } from '@nestjs/common';
import {
  absenceListQuerySchema,
  entityIdSchema,
  saveAbsenceSchema,
  type AbsenceItem,
  type AbsenceListQueryDto,
  type SaveAbsenceDto,
} from '@reflex/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { RequirePermissions } from '../permissions/require-permissions.decorator';
import { AbsencesService } from './absences.service';

/** Отсутствия сотрудников (шаг 149). */
@Controller('absences')
export class AbsencesController {
  constructor(private readonly absences: AbsencesService) {}

  @Get()
  @RequirePermissions('workTime.view')
  list(@Query(new ZodValidationPipe(absenceListQuerySchema)) query: AbsenceListQueryDto): Promise<AbsenceItem[]> {
    return this.absences.list(query);
  }

  @Post()
  @RequirePermissions('workTime.manage')
  create(
    @Body(new ZodValidationPipe(saveAbsenceSchema)) dto: SaveAbsenceDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<AbsenceItem> {
    return this.absences.create(dto, request.user);
  }

  @Put(':id')
  @RequirePermissions('workTime.manage')
  update(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Body(new ZodValidationPipe(saveAbsenceSchema)) dto: SaveAbsenceDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<AbsenceItem> {
    return this.absences.update(id, dto, request.user);
  }

  @Delete(':id')
  @RequirePermissions('workTime.manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.absences.remove(id, request.user);
  }
}
