import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import {
  createDepartmentSchema,
  entityIdSchema,
  moveDepartmentSchema,
  renameDepartmentSchema,
  type CreateDepartmentDto,
  type DepartmentItem,
  type MoveDepartmentDto,
  type RenameDepartmentDto,
} from '@reflex/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { CsrfGuard } from '../auth/csrf.guard';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { SessionGuard } from '../auth/session.guard';
import { PermissionsGuard } from '../permissions/permissions.guard';
import { RequirePermissions } from '../permissions/require-permissions.decorator';
import { DepartmentsService } from './departments.service';

@Controller('departments')
export class DepartmentsController {
  constructor(private readonly departments: DepartmentsService) {}

  @Get()
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('departments.view')
  list(): Promise<DepartmentItem[]> {
    return this.departments.list();
  }

  @Get(':id')
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('departments.view')
  get(@Param('id', new ZodValidationPipe(entityIdSchema)) id: string): Promise<DepartmentItem> {
    return this.departments.get(id);
  }

  @Post()
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('departments.manage')
  create(
    @Body(new ZodValidationPipe(createDepartmentSchema)) dto: CreateDepartmentDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<DepartmentItem> {
    return this.departments.create(dto, request.user);
  }

  @Put(':id')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('departments.manage')
  rename(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Body(new ZodValidationPipe(renameDepartmentSchema)) dto: RenameDepartmentDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<DepartmentItem> {
    return this.departments.rename(id, dto, request.user);
  }

  @Post(':id/move')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('departments.manage')
  move(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Body(new ZodValidationPipe(moveDepartmentSchema)) dto: MoveDepartmentDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<DepartmentItem> {
    return this.departments.move(id, dto, request.user);
  }

  @Delete(':id')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('departments.manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.departments.remove(id, request.user);
  }
}
