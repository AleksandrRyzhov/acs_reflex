import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { journalQuerySchema, type JournalPage, type JournalQueryDto } from '@reflex/shared';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { SessionGuard } from '../auth/session.guard';
import { PermissionsGuard } from '../permissions/permissions.guard';
import { PermissionsService } from '../permissions/permissions.service';
import { RequirePermissions } from '../permissions/require-permissions.decorator';
import { JournalService } from './journal.service';

@Controller('events')
export class JournalController {
  constructor(
    private readonly journal: JournalService,
    private readonly permissions: PermissionsService,
  ) {}

  @Get()
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('journal.view')
  async list(
    @Query(new ZodValidationPipe(journalQuerySchema)) query: JournalQueryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<JournalPage> {
    const effective = await this.permissions.getEffectivePermissions(request.user);
    return this.journal.getPage(query, effective);
  }
}
