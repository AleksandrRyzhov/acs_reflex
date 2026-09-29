import { createReadStream } from 'node:fs';
import { Controller, Get, Param, Res, StreamableFile, UseGuards } from '@nestjs/common';
import { AppException, accessEventPhotoParamsSchema, type AccessEventPhotoParamsDto } from '@reflex/shared';
import type { Response } from 'express';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import { SessionGuard } from '../../auth/session.guard';
import { PermissionsGuard } from '../../permissions/permissions.guard';
import { RequirePermissions } from '../../permissions/require-permissions.decorator';
import { PassagePhotoStorage } from './passage-photo-storage';

/**
 * Passage photos (step 102; ADR-0017). The journal of passages (step 103)
 * builds the link from its row: `passagePhotoKeyOfRow`.
 */
@Controller('access-events')
export class AccessEventPhotosController {
  constructor(private readonly storage: PassagePhotoStorage) {}

  /**
   * `accessEvents.view`: a photo of a passage is as personal as the passage.
   * Checked on every request — the files are never served as static.
   * 404 — no photo: the mode did not keep it, the terminal took none (a card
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
