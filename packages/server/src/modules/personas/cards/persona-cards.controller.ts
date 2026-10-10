import { Body, Controller, Delete, HttpCode, HttpStatus, Param, Post, Req } from '@nestjs/common';
import { assignCardSchema, entityIdSchema, type AssignCardDto, type PersonaCardInfo } from '@reflex/shared';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import type { AuthenticatedRequest } from '../../auth/session.guard';
import { RequirePermissions } from '../../permissions/require-permissions.decorator';
import { PersonaCardsService } from './persona-cards.service';
import { AllowInRestrictedMode } from '../../license/allow-in-restricted-mode.decorator';

@Controller('personas/:id/cards')
export class PersonaCardsController {
  constructor(private readonly cards: PersonaCardsService) {}

  @Post()
  @RequirePermissions('personas.update')
  assign(
    @Param('id', new ZodValidationPipe(entityIdSchema)) personaId: string,
    @Body(new ZodValidationPipe(assignCardSchema)) dto: AssignCardDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<PersonaCardInfo> {
    return this.cards.assign(personaId, dto, request.user);
  }

  @Delete(':cardId')
  @AllowInRestrictedMode()
  @RequirePermissions('personas.update')
  @HttpCode(HttpStatus.NO_CONTENT)
  revoke(
    @Param('id', new ZodValidationPipe(entityIdSchema)) personaId: string,
    @Param('cardId', new ZodValidationPipe(entityIdSchema)) cardId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.cards.revoke(personaId, cardId, request.user);
  }
}
