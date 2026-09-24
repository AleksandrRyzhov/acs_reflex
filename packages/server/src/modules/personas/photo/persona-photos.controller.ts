import { createReadStream } from 'node:fs';
import { access } from 'node:fs/promises';
import {
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Logger,
  Param,
  Put,
  Query,
  Req,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import {
  AppException,
  entityIdSchema,
  PHOTO_ACCEPTED_TYPES,
  PHOTO_MAX_BYTES,
  photoVariantQuerySchema,
  type PersonaPhotoInfo,
  type PhotoVariantQueryDto,
} from '@reflex/shared';
import type { Response } from 'express';
import { readRawBody } from '../../../common/http/read-raw-body';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import { AppConfigService } from '../../../config/app-config.service';
import { CsrfGuard } from '../../auth/csrf.guard';
import type { AuthenticatedRequest } from '../../auth/session.guard';
import { SessionGuard } from '../../auth/session.guard';
import { PermissionsGuard } from '../../permissions/permissions.guard';
import { RequirePermissions } from '../../permissions/require-permissions.decorator';
import { PersonaPhotosService } from './persona-photos.service';

/**
 * Фото сотрудника (шаг 68, ADR-0010). Загрузка — сырым телом `image/jpeg`
 * или `image/png`, а не multipart: тело из одного файла читается потоком
 * без парсера (`multer`).
 */
@Controller('personas/:id/photo')
export class PersonaPhotosController {
  private readonly logger = new Logger(PersonaPhotosController.name);

  constructor(
    private readonly photos: PersonaPhotosService,
    private readonly config: AppConfigService,
  ) {}

  @Put()
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('personas.update')
  async upload(
    @Param('id', new ZodValidationPipe(entityIdSchema)) personaId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<PersonaPhotoInfo> {
    // Заявленный тип нужен лишь для того, чтобы запрос вообще приняли;
    // настоящий тип определит probeImage по сигнатуре.
    const declared = (request.headers['content-type'] ?? '').split(';', 1)[0]!.trim().toLowerCase();
    if (!(PHOTO_ACCEPTED_TYPES as readonly string[]).includes(declared)) {
      throw new AppException('photo.unsupportedType');
    }
    const bytes = await readRawBody(request, PHOTO_MAX_BYTES);
    return this.photos.upload(personaId, bytes, request.user);
  }

  @Delete()
  @UseGuards(SessionGuard, PermissionsGuard, CsrfGuard)
  @RequirePermissions('personas.update')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(
    @Param('id', new ZodValidationPipe(entityIdSchema)) personaId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.photos.remove(personaId, request.user);
  }

  /**
   * Права проверяются на каждый запрос — файлы не отдаются статикой.
   * Кэш вечный (`immutable`): URL из PersonaPhotoInfo содержит `?v=<sha>`,
   * новое фото — новый URL. `private` — ответ за сессией, общим прокси его
   * хранить нельзя.
   */
  @Get()
  @UseGuards(SessionGuard, PermissionsGuard)
  @RequirePermissions('personas.view')
  async download(
    @Param('id', new ZodValidationPipe(entityIdSchema)) personaId: string,
    @Query(new ZodValidationPipe(photoVariantQuerySchema)) query: PhotoVariantQueryDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile | undefined> {
    const file = await this.photos.file(personaId, query.variant);

    // Content-Type — из БД (для превью — всегда JPEG), не из расширения и не
    // из запроса на загрузку; nosniff запрещает браузеру угадывать его заново.
    response.setHeader('Content-Type', file.contentType);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    response.setHeader('ETag', `"${file.sha256}"`);

    const prefix = this.config.photoXAccelPrefix;
    if (prefix) {
      // Файл отдаст nginx из internal-location (контракт — ADR-0010, настройка — шаг 82).
      response.setHeader('X-Accel-Redirect', `${prefix}${file.relativePath}`);
      return undefined;
    }

    try {
      await access(file.absolutePath);
    } catch {
      // Строка есть, файла нет — каталог фото потерян или не восстановлен из бэкапа.
      this.logger.error(`Файл фото ${file.relativePath} отсутствует на диске (сотрудник ${personaId})`);
      throw new AppException('common.notFound');
    }
    return new StreamableFile(createReadStream(file.absolutePath), { type: file.contentType });
  }
}
