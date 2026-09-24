import { Body, Controller, Delete, HttpCode, HttpStatus, Param, Post, Req, UseGuards } from '@nestjs/common';
import { assignPlateSchema, entityIdSchema, type AssignPlateDto, type PersonaPlateInfo } from '@reflex/shared';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import { CsrfGuard } from '../../auth/csrf.guard';
import type { AuthenticatedRequest } from '../../auth/session.guard';
import { SessionGuard } from '../../auth/session.guard';
import { PermissionsGuard } from '../../permissions/permissions.guard';
import { RequirePermissions } from '../../permissions/require-permissions.decorator';
import { PersonaPlatesService } from './persona-plates.service';

@Controller('personas/:id/plates')
export class PersonaPlatesController {
  constructor(private readonly plates: PersonaPlatesService) {}

  @Post()
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('personas.update')
  assign(
    @Param('id', new ZodValidationPipe(entityIdSchema)) personaId: string,
    @Body(new ZodValidationPipe(assignPlateSchema)) dto: AssignPlateDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<PersonaPlateInfo> {
    return this.plates.assign(personaId, dto, request.user);
  }

  @Delete(':plateId')
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('personas.update')
  @HttpCode(HttpStatus.NO_CONTENT)
  revoke(
    @Param('id', new ZodValidationPipe(entityIdSchema)) personaId: string,
    @Param('plateId', new ZodValidationPipe(entityIdSchema)) plateId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.plates.revoke(personaId, plateId, request.user);
  }
}
