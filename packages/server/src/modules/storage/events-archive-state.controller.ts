import { Controller, Get } from '@nestjs/common';
import type { EventsArchiveStateResponse } from '@reflex/shared';
import { SessionOnly } from '../access/access.decorators';
import { EventsArchiveState } from '../events/events-archive-state';

/**
 * Граница архива журнала (шаг 235, ADR-0047, п. 19). Только сессия: границу
 * показывают экраны отчётов и журнала людям без `system.view`, секрета в ней нет.
 */
@Controller('events-archive')
export class EventsArchiveStateController {
  constructor(private readonly state: EventsArchiveState) {}

  @Get('state')
  @SessionOnly()
  get(): EventsArchiveStateResponse {
    const boundary = this.state.boundary();
    return { boundary: boundary === null ? null : boundary.toISOString().slice(0, 10) };
  }
}
