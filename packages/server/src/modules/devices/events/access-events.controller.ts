import { createReadStream } from 'node:fs';
import { Controller, Get, Param, Query, Res, StreamableFile, UseGuards } from '@nestjs/common';
import {
  AppException,
  accessEventPhotoParamsSchema,
  accessEventsQuerySchema,
  type AccessEventEntry,
  type AccessEventPhotoParamsDto,
  type AccessEventsPage,
  type AccessEventsQueryDto,
} from '@reflex/shared';
import type { Response } from 'express';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import { SessionGuard } from '../../auth/session.guard';
import { PermissionsGuard } from '../../permissions/permissions.guard';
import { RequirePermissions } from '../../permissions/require-permissions.decorator';
import { AccessEventsService } from './access-events.service';
import { PassagePhotoStorage } from './passage-photo-storage';

/**
 * The journal of passages (step 103) and passage photos (step 102;
 * ADR-0017). `accessEvents.view` for both: passages are personal data
 * (stage2 plan, «Права»), apart from the operators' journal (`journal.view`).
 */
@Controller('access-events')
export class AccessEventsController {
  constructor(
    private readonly accessEvents: AccessEventsService,
    private readonly storage: PassagePhotoStorage,
  ) {}

  /** Newest first, by pages of 50; the period is a day unless `from` says otherwise. */
  @Get()
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('accessEvents.view')
  list(@Query(new ZodValidationPipe(accessEventsQuerySchema)) query: AccessEventsQueryDto): Promise<AccessEventsPage> {
    return this.accessEvents.getPage(query);
  }

  /**
   * Door alarms received in the last minutes (step 105) — what the client
   * notifies operators about. Rows of the journal, same right.
   */
  @Get('door-alarms')
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('accessEvents.view')
  doorAlarms(): Promise<AccessEventEntry[]> {
    return this.accessEvents.getDoorAlarms();
  }

  /**
   * `accessEvents.view`: a photo of a passage is as personal as the passage.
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
  @RequirePermissions('accessEvents.view')
  async photo(
    @Param(new ZodValidationPipe(accessEventPhotoParamsSchema)) params: AccessEventPhotoParamsDto,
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
