import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Put, Req } from '@nestjs/common';
import {
  entityIdSchema,
  saveAccessGroupSchema,
  type AccessGroupDetail,
  type AccessGroupListItem,
  type AccessGroupReference,
  type SaveAccessGroupDto,
} from '@reflex/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { RequirePermissions } from '../permissions/require-permissions.decorator';
import { AccessGroupsService } from './access-groups.service';

@Controller('access-groups')
export class AccessGroupsController {
  constructor(private readonly accessGroups: AccessGroupsService) {}

  @Get()
  @RequirePermissions('accessGroups.view')
  list(): Promise<AccessGroupListItem[]> {
    return this.accessGroups.list();
  }

  // Объявлен раньше `:id`: Express сопоставляет маршруты по порядку,
  // и `:id` с проверкой UUID иначе ответил бы на `reference` ошибкой 400.
  @Get('reference')
  @RequirePermissions('accessGroups.view')
  reference(): Promise<AccessGroupReference> {
    return this.accessGroups.reference();
  }

  @Get(':id')
  @RequirePermissions('accessGroups.view')
  get(@Param('id', new ZodValidationPipe(entityIdSchema)) id: string): Promise<AccessGroupDetail> {
    return this.accessGroups.get(id);
  }

  @Post()
  @RequirePermissions('accessGroups.manage')
  create(
    @Body(new ZodValidationPipe(saveAccessGroupSchema)) dto: SaveAccessGroupDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<AccessGroupDetail> {
    return this.accessGroups.create(dto, request.user);
  }

  @Put(':id')
  @RequirePermissions('accessGroups.manage')
  update(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Body(new ZodValidationPipe(saveAccessGroupSchema)) dto: SaveAccessGroupDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<AccessGroupDetail> {
    return this.accessGroups.update(id, dto, request.user);
  }

  @Delete(':id')
  @RequirePermissions('accessGroups.manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.accessGroups.remove(id, request.user);
  }
}
