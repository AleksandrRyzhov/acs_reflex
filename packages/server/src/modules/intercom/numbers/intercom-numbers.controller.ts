import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Put, Req } from '@nestjs/common';
import {
  entityIdSchema,
  intercomDeviceCenterInputSchema,
  intercomNumberInputSchema,
  intercomSettingsInputSchema,
  type IntercomDeviceCenterInput,
  type IntercomNumberInput,
  type IntercomNumberOption,
  type IntercomNumberView,
  type IntercomSettingsInput,
  type IntercomSettingsView,
} from '@reflex/shared';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import type { AuthenticatedRequest } from '../../auth/session.guard';
import { RequireFeature } from '../../access/access.decorators';
import { RequirePermissions } from '../../permissions/require-permissions.decorator';
import { IntercomNumbersService } from './intercom-numbers.service';

@Controller('intercom')
@RequireFeature('intercom')
export class IntercomNumbersController {
  constructor(private readonly numbers: IntercomNumbersService) {}

  @Get('numbers')
  @RequirePermissions('intercom.manage')
  list(): Promise<IntercomNumberView[]> {
    return this.numbers.list();
  }

  /** Список для фильтра правила рассылки (шаг 180): без адресатов и настроек. */
  @Get('numbers/options')
  @RequirePermissions('intercom.use')
  options(): Promise<IntercomNumberOption[]> {
    return this.numbers.options();
  }

  @Post('numbers')
  @RequirePermissions('intercom.manage')
  create(
    @Body(new ZodValidationPipe(intercomNumberInputSchema)) input: IntercomNumberInput,
    @Req() request: AuthenticatedRequest,
  ): Promise<IntercomNumberView> {
    return this.numbers.create(input, request.user);
  }

  @Put('numbers/:id')
  @RequirePermissions('intercom.manage')
  update(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Body(new ZodValidationPipe(intercomNumberInputSchema)) input: IntercomNumberInput,
    @Req() request: AuthenticatedRequest,
  ): Promise<IntercomNumberView> {
    return this.numbers.update(id, input, request.user);
  }

  @Delete('numbers/:id')
  @RequirePermissions('intercom.manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param('id', new ZodValidationPipe(entityIdSchema)) id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.numbers.remove(id, request.user);
  }

  @Get('settings')
  @RequirePermissions('intercom.manage')
  settings(): Promise<IntercomSettingsView> {
    return this.numbers.settings();
  }

  @Put('settings')
  @RequirePermissions('intercom.manage')
  setCenter(
    @Body(new ZodValidationPipe(intercomSettingsInputSchema)) input: IntercomSettingsInput,
    @Req() request: AuthenticatedRequest,
  ): Promise<IntercomSettingsView> {
    return this.numbers.setCenter(input, request.user);
  }

  @Put('devices/:deviceId/center')
  @RequirePermissions('intercom.manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  setDeviceCenter(
    @Param('deviceId', new ZodValidationPipe(entityIdSchema)) deviceId: string,
    @Body(new ZodValidationPipe(intercomDeviceCenterInputSchema)) input: IntercomDeviceCenterInput,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.numbers.setDeviceCenter(deviceId, input, request.user);
  }
}
