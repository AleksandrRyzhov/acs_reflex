import { createReadStream } from 'node:fs';
import { access } from 'node:fs/promises';
import { Controller, Get, Logger, Param, Query, Res, StreamableFile, UseGuards } from '@nestjs/common';
import {
  AppException,
  journalPhotoParamsSchema,
  photoControlDeviceParamsSchema,
  photoControlPersonaParamsSchema,
  photoControlPersonaPhotoQuerySchema,
  type JournalPhotoParamsDto,
  type PhotoControlDevice,
  type PhotoControlDeviceParamsDto,
  type PhotoControlLatest,
  type PhotoControlPersonaParamsDto,
  type PhotoControlPersonaPhotoQueryDto,
} from '@reflex/shared';
import type { Response } from 'express';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import { AppConfigService } from '../../config/app-config.service';
import { SessionGuard } from '../auth/session.guard';
import { PassagePhotoStorage } from '../devices/events/passage-photo-storage';
import { PermissionsGuard } from '../permissions/permissions.guard';
import { RequirePermissions } from '../permissions/require-permissions.decorator';
import { PersonaPhotosService } from '../personas/photo/persona-photos.service';
import { PhotoControlService } from './photo-control.service';

/** Both kinds of photo are named by their content: cached for good, behind the session only. */
const IMMUTABLE_PRIVATE = 'private, max-age=31536000, immutable';

/**
 * Photo control — everything under `photoControl.view`, the frames and the
 * persona photos too: the screen is for comparing the face at the door with
 * the photo on file, and a guard at the post has neither the journal nor the
 * personas list. Checked on every request, never served as static.
 */
@Controller('photo-control')
export class PhotoControlController {
  private readonly logger = new Logger(PhotoControlController.name);

  constructor(
    private readonly photoControl: PhotoControlService,
    private readonly frames: PassagePhotoStorage,
    private readonly personaPhotos: PersonaPhotosService,
    private readonly config: AppConfigService,
  ) {}

  @Get('devices')
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('photoControl.view')
  devices(): Promise<PhotoControlDevice[]> {
    return this.photoControl.listDevices();
  }

  @Get('devices/:deviceId/latest')
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('photoControl.view')
  latest(
    @Param(new ZodValidationPipe(photoControlDeviceParamsSchema)) params: PhotoControlDeviceParamsDto,
  ): Promise<PhotoControlLatest> {
    return this.photoControl.latestPassage(params.deviceId);
  }

  /** The frame of a passage — the same key and answers as the journal's (ADR-0017, п. 8). */
  @Get('frames/:deviceId/:serialNo/:time')
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('photoControl.view')
  async frame(
    @Param(new ZodValidationPipe(journalPhotoParamsSchema)) params: JournalPhotoParamsDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const path = await this.frames.find({
      deviceId: params.deviceId,
      serialNo: BigInt(params.serialNo),
      deviceTime: new Date(Number(params.time) * 1000),
    });
    if (path === null) throw new AppException('common.notFound');

    response.setHeader('Content-Type', 'image/jpeg');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', IMMUTABLE_PRIVATE);
    return new StreamableFile(createReadStream(path), { type: 'image/jpeg' });
  }

  /** The persona's photo from the database — as `GET /personas/:id/photo`, under this screen's right. */
  @Get('personas/:personaId/photo')
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('photoControl.view')
  async personaPhoto(
    @Param(new ZodValidationPipe(photoControlPersonaParamsSchema)) params: PhotoControlPersonaParamsDto,
    @Query(new ZodValidationPipe(photoControlPersonaPhotoQuerySchema)) query: PhotoControlPersonaPhotoQueryDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile | undefined> {
    const file = await this.personaPhotos.file(params.personaId, query.variant);

    response.setHeader('Content-Type', file.contentType);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', IMMUTABLE_PRIVATE);
    response.setHeader('ETag', `"${file.sha256}"`);

    const prefix = this.config.photoXAccelPrefix;
    if (prefix) {
      response.setHeader('X-Accel-Redirect', `${prefix}${file.relativePath}`);
      return undefined;
    }

    try {
      await access(file.absolutePath);
    } catch {
      this.logger.error(`Photo file ${file.relativePath} is missing on disk (persona ${params.personaId})`);
      throw new AppException('common.notFound');
    }
    return new StreamableFile(createReadStream(file.absolutePath), { type: file.contentType });
  }
}
