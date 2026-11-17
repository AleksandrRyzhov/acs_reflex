import { Controller, Get, Param, Query, Req, Res, StreamableFile } from '@nestjs/common';
import { missedCallIdSchema, missedCallsQuerySchema, type MissedCallView, type MissedCallsQueryDto } from '@reflex/shared';
import type { Response } from 'express';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import { RequireFeature, SessionOnly } from '../../access/access.decorators';
import type { AuthenticatedRequest } from '../../auth/session.guard';
import { IntercomMissedCallsService } from './intercom-missed-calls.service';

/**
 * Пропущенные вызовы (шаг 217). Адресат проверяется в сервисе, как у живых
 * вызовов: право `intercom.use` не нужно. `all=1` — только с `intercom.manage`.
 */
@Controller('intercom/calls/missed')
@RequireFeature('intercom')
export class IntercomMissedCallsController {
  constructor(private readonly missed: IntercomMissedCallsService) {}

  @Get()
  @SessionOnly()
  list(
    @Query(new ZodValidationPipe(missedCallsQuerySchema)) query: MissedCallsQueryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<MissedCallView[]> {
    return this.missed.list(request.user, query);
  }

  /**
   * Снимок звонящего — лицо посетителя: проверка на каждый запрос, файлы не
   * раздаются статикой. `private` — за сессией, общий прокси не хранит.
   */
  @Get(':id/snapshot')
  @SessionOnly()
  async snapshot(
    @Param('id', new ZodValidationPipe(missedCallIdSchema)) id: string,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const jpeg = await this.missed.snapshot(request.user, id);
    response.setHeader('Content-Type', 'image/jpeg');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'private, max-age=3600');
    return new StreamableFile(jpeg, { type: 'image/jpeg' });
  }
}
