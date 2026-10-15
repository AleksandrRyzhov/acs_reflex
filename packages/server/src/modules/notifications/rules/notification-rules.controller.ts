import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Put, Req } from '@nestjs/common';
import {
  entityIdSchema,
  saveNotificationRuleSchema,
  setNotificationRuleEnabledSchema,
  type NotificationRuleItem,
  type SaveNotificationRuleDto,
  type SetNotificationRuleEnabledDto,
} from '@reflex/shared';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import type { AuthenticatedRequest } from '../../auth/session.guard';
import { RequirePermissions } from '../../permissions/require-permissions.decorator';
import { NotificationRulesService } from './notification-rules.service';

// Правила событий (шаг 163). Права на сами триггеры правила проверяет сервис.
// Изменения закрыты в ограниченном режиме лицензии (ADR-0032, п. 9): @AllowInRestrictedMode не ставится.
@Controller('notification-rules')
export class NotificationRulesController {
  constructor(private readonly rules: NotificationRulesService) {}

  @Get()
  @RequirePermissions('notifications.view')
  list(): Promise<NotificationRuleItem[]> {
    return this.rules.list();
  }

  @Get(':id')
  @RequirePermissions('notifications.view')
  get(@Param('id', new ZodValidationPipe(entityIdSchema)) id: string): Promise<NotificationRuleItem> {
    return this.rules.get(id);
  }

  @Post()
  @RequirePermissions('notifications.manage')
  create(
    @Body(new ZodValidationPipe(saveNotificationRuleSchema)) dto: SaveNotificationRuleDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<NotificationRuleItem> {
    return this.rules.create(dto, request.user);
  }

  @Put(':id')
  @RequirePermissions('notifications.manage')
  update(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Body(new ZodValidationPipe(saveNotificationRuleSchema)) dto: SaveNotificationRuleDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<NotificationRuleItem> {
    return this.rules.update(id, dto, request.user);
  }

  @Put(':id/enabled')
  @RequirePermissions('notifications.manage')
  setEnabled(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Body(new ZodValidationPipe(setNotificationRuleEnabledSchema)) dto: SetNotificationRuleEnabledDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<NotificationRuleItem> {
    return this.rules.setEnabled(id, dto.enabled, request.user);
  }

  /** Пример сообщения правила всем его получателям — через очередь доставки (шаг 165). */
  @Post(':id/test')
  @RequirePermissions('notifications.manage')
  @HttpCode(HttpStatus.ACCEPTED)
  sendTest(@Param('id', new ZodValidationPipe(entityIdSchema)) id: string): Promise<void> {
    return this.rules.sendTest(id);
  }

  @Delete(':id')
  @RequirePermissions('notifications.manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.rules.remove(id, request.user);
  }
}
