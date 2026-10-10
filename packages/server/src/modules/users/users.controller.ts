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
} from '@nestjs/common';
import {
  type ChangeOwnPasswordDto,
  type ChangePasswordDto,
  type CreateUserDto,
  type UpdateUserDto,
  type UserDetail,
  type UserListItem,
  changeOwnPasswordSchema,
  changePasswordSchema,
  createUserSchema,
  updateUserSchema,
} from '@reflex/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { SessionOnly } from '../access/access.decorators';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { RequirePermissions } from '../permissions/require-permissions.decorator';
import { UsersService } from './users.service';
import { AllowInRestrictedMode } from '../license/allow-in-restricted-mode.decorator';

@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @RequirePermissions('users.view')
  list(): Promise<UserListItem[]> {
    return this.users.list();
  }

  @Get(':id')
  @RequirePermissions('users.view')
  get(@Param('id') id: string): Promise<UserDetail> {
    return this.users.get(id);
  }

  @Post()
  @RequirePermissions('users.create')
  create(
    @Body(new ZodValidationPipe(createUserSchema)) dto: CreateUserDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<UserDetail> {
    return this.users.create(dto, request.user);
  }

  @Patch(':id')
  @RequirePermissions('users.update')
  update(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateUserSchema)) dto: UpdateUserDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<UserDetail> {
    return this.users.update(id, dto, request.user);
  }

  /**
   * Смена своего пароля — любому вошедшему оператору, с текущим паролем.
   * Объявлен раньше `:id/password`: иначе Express принял бы `me` за id.
   */
  @Post('me/password')
  @AllowInRestrictedMode()
  @SessionOnly()
  @HttpCode(HttpStatus.NO_CONTENT)
  changeOwnPassword(
    @Body(new ZodValidationPipe(changeOwnPasswordSchema)) dto: ChangeOwnPasswordDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.users.changeOwnPassword(request.user, dto, {
      ipAddress: request.ip,
      currentTokenHash: request.session.tokenHash,
    });
  }

  @Post(':id/password')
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
  @RequirePermissions('users.delete')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id') id: string, @Req() request: AuthenticatedRequest): Promise<void> {
    return this.users.remove(id, request.user);
  }
}
