import { Controller, Get, Query } from '@nestjs/common';
import {
  REPORT_CATALOG,
  presenceQuerySchema,
  type PresenceQueryDto,
  type PresenceSnapshot,
  type PresenceSummary,
} from '@reflex/shared';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import { RequirePermissions } from '../../permissions/require-permissions.decorator';
import { PresenceService } from './presence.service';

/**
 * Табло «Кто на объекте» (шаг 145): право — как у отчёта `presence`. `GET` —
 * открывается и в ограниченном режиме лицензии.
 */
@Controller('presence')
export class PresenceController {
  constructor(private readonly presence: PresenceService) {}

  @Get()
  @RequirePermissions(REPORT_CATALOG.presence.permission)
  snapshot(@Query(new ZodValidationPipe(presenceQuerySchema)) query: PresenceQueryDto): Promise<PresenceSnapshot> {
    return this.presence.snapshot(query);
  }

  @Get('summary')
  @RequirePermissions(REPORT_CATALOG.presence.permission)
  summary(): Promise<PresenceSummary> {
    return this.presence.summary();
  }
}
