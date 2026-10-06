import { createReadStream } from 'node:fs';
import { Controller, Get, Param, Query, Req, Res, StreamableFile, UseGuards } from '@nestjs/common';
import {
  AppException,
  journalPhotoParamsSchema,
  journalQuerySchema,
  type AccessJournalEntry,
  type PassageOutcomeMark,
  type JournalPage,
  type JournalPhotoParamsDto,
  type JournalQueryDto,
} from '@reflex/shared';
import type { Response } from 'express';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { SessionGuard } from '../auth/session.guard';
import { PassagePhotoStorage } from '../devices/events/passage-photo-storage';
import { PermissionsGuard } from '../permissions/permissions.guard';
import { PermissionsService } from '../permissions/permissions.service';
import { RequirePermissions } from '../permissions/require-permissions.decorator';
import { JournalService } from './journal.service';

/**
 * The single journal (ADR-0023, п. 13): the feed, fresh door alarms and
 * passage photos — all under `journal.view` (п. 8). Audit entries are
 * additionally filtered by the right of their type, in the service.
 */
@Controller('events')
export class JournalController {
  constructor(
    private readonly journal: JournalService,
    private readonly permissions: PermissionsService,
    private readonly storage: PassagePhotoStorage,
  ) {}

  /** Newest first, by pages of 50; the period is a day unless `from` says otherwise. */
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

  /** Outcomes of accesses by the door sensor in the last minutes (ADR-0024) — the live feed's marks. */
  @Get('passage-outcomes')
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('journal.view')
  passageOutcomes(): Promise<PassageOutcomeMark[]> {
    return this.journal.getRecentPassageOutcomes();
  }

  /** Door alarms received in the last minutes (step 105) — what the client notifies operators about. */
  @Get('door-alarms')
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('journal.view')
  doorAlarms(): Promise<AccessJournalEntry[]> {
    return this.journal.getDoorAlarms();
  }

  /**
   * A photo of a passage (step 102, ADR-0017) is as personal as the passage.
   * Checked on every request — the files are never served as static.
   * 404 — no photo: photos were off, the terminal took none (a card
   * passage), or it is past the retention; the journal tells these apart
   * by the event and its age, not by this answer.
   *
   * Cached for good (`immutable`): a key names one event's photo, never
   * another; `private` — behind the session, no shared proxy may keep it.
   * Not through nginx `X-Accel-Redirect` like persona photos: ~30 KB, opened
   * one at a time from the journal.
   */
  @Get(':deviceId/:serialNo/:time/photo')
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('journal.view')
  async photo(
    @Param(new ZodValidationPipe(journalPhotoParamsSchema)) params: JournalPhotoParamsDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const path = await this.storage.find({
      deviceId: params.deviceId,
      serialNo: BigInt(params.serialNo),
      deviceTime: new Date(Number(params.time) * 1000),
    });
    if (path === null) throw new AppException('common.notFound');

    response.setHeader('Content-Type', 'image/jpeg');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    return new StreamableFile(createReadStream(path), { type: 'image/jpeg' });
  }
}
