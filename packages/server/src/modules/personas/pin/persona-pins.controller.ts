import { Body, Controller, Delete, HttpCode, HttpStatus, Param, Put, Req } from '@nestjs/common';
import { entityIdSchema, setPinSchema, type SetPinDto } from '@reflex/shared';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import type { AuthenticatedRequest } from '../../auth/session.guard';
import { RequirePermissions } from '../../permissions/require-permissions.decorator';
import { PersonaPinsService } from './persona-pins.service';
import { AllowInRestrictedMode } from '../../license/allow-in-restricted-mode.decorator';

/**
 * Пин-код сотрудника (шаг 67). Оба метода отвечают 204 без тела: о пине
 * наружу отдаётся только `hasPin` в деталях и списке сотрудников — клиент
 * узнает его, перечитав сотрудника (ADR-0009).
 */
@Controller('personas/:id/pin')
export class PersonaPinsController {
  constructor(private readonly pins: PersonaPinsService) {}

  @Put()
  @RequirePermissions('personas.update')
  @HttpCode(HttpStatus.NO_CONTENT)
  set(
    @Param('id', new ZodValidationPipe(entityIdSchema)) personaId: string,
    @Body(new ZodValidationPipe(setPinSchema)) dto: SetPinDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.pins.set(personaId, dto, request.user);
  }

  @Delete()
  @AllowInRestrictedMode()
  @RequirePermissions('personas.update')
  @HttpCode(HttpStatus.NO_CONTENT)
  clear(
    @Param('id', new ZodValidationPipe(entityIdSchema)) personaId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.pins.clear(personaId, request.user);
  }
}
