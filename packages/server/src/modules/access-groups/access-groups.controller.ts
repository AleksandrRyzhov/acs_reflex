import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import {
  entityIdSchema,
  saveAccessGroupSchema,
  type AccessGroupDetail,
  type AccessGroupListItem,
  type AccessGroupReference,
  type SaveAccessGroupDto,
} from '@reflex/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { CsrfGuard } from '../auth/csrf.guard';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { SessionGuard } from '../auth/session.guard';
import { PermissionsGuard } from '../permissions/permissions.guard';
import { RequirePermissions } from '../permissions/require-permissions.decorator';
import { AccessGroupsService } from './access-groups.service';

@Controller('access-groups')
export class AccessGroupsController {
  constructor(private readonly accessGroups: AccessGroupsService) {}

  @Get()
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('accessGroups.view')
  list(): Promise<AccessGroupListItem[]> {
    return this.accessGroups.list();
  }

  // Объявлен раньше `:id`: Express сопоставляет маршруты по порядку,
  // и `:id` с проверкой UUID иначе ответил бы на `reference` ошибкой 400.
  @Get('reference')
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('accessGroups.view')
  reference(): Promise<AccessGroupReference> {
    return this.accessGroups.reference();
  }

  @Get(':id')
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('accessGroups.view')
  get(@Param('id', new ZodValidationPipe(entityIdSchema)) id: string): Promise<AccessGroupDetail> {
    return this.accessGroups.get(id);
  }

  @Post()
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('accessGroups.manage')
  create(
    @Body(new ZodValidationPipe(saveAccessGroupSchema)) dto: SaveAccessGroupDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<AccessGroupDetail> {
    return this.accessGroups.create(dto, request.user);
  }

  @Put(':id')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('accessGroups.manage')
  update(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Body(new ZodValidationPipe(saveAccessGroupSchema)) dto: SaveAccessGroupDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<AccessGroupDetail> {
    return this.accessGroups.update(id, dto, request.user);
  }

  @Delete(':id')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('accessGroups.manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.accessGroups.remove(id, request.user);
  }
}
