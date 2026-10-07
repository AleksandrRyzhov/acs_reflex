import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  entityIdSchema,
  personaHistoryQuerySchema,
  type PersonaHistoryPage,
  type PersonaHistoryQuery,
} from '@reflex/shared';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import { RequirePermissions } from '../../permissions/require-permissions.decorator';
import { PersonaHistoryService } from './persona-history.service';

/** Лента истории изменений сотрудника (шаг 71). */
@Controller('personas/:id/history')
export class PersonaHistoryController {
  constructor(private readonly history: PersonaHistoryService) {}

  @Get()
  @RequirePermissions('personas.history')
  page(
    @Param('id', new ZodValidationPipe(entityIdSchema)) personaId: string,
    @Query(new ZodValidationPipe(personaHistoryQuerySchema)) query: PersonaHistoryQuery,
  ): Promise<PersonaHistoryPage> {
    return this.history.page(personaId, query.cursor);
  }
}
