import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  type ChangePasswordDto,
  type CreateUserDto,
  type UpdateUserDto,
  type UserDetail,
  type UserListItem,
  changePasswordSchema,
  createUserSchema,
  updateUserSchema,
} from '@reflex/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { CsrfGuard } from '../auth/csrf.guard';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { SessionGuard } from '../auth/session.guard';
import { PermissionsGuard } from '../permissions/permissions.guard';
import { RequirePermissions } from '../permissions/require-permissions.decorator';
import { UsersService } from './users.service';

@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('users.view')
  list(): Promise<UserListItem[]> {
    return this.users.list();
  }

  @Get(':id')
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('users.view')
  get(@Param('id') id: string): Promise<UserDetail> {
    return this.users.get(id);
  }

  @Post()
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('users.create')
  create(
    @Body(new ZodValidationPipe(createUserSchema)) dto: CreateUserDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<UserDetail> {
    return this.users.create(dto, request.user);
  }

  @Patch(':id')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('users.update')
  update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateUserSchema)) dto: UpdateUserDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<UserDetail> {
    return this.users.update(id, dto, request.user);
  }

  @Post(':id/password')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('users.update')
  @HttpCode(HttpStatus.NO_CONTENT)
  changePassword(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(changePasswordSchema)) dto: ChangePasswordDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.users.changePassword(id, dto, request.user);
  }

  @Delete(':id')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('users.delete')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id') id: string, @Req() request: AuthenticatedRequest): Promise<void> {
    return this.users.remove(id, request.user);
  }
}
