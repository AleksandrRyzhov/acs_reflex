import { Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Req, Res } from '@nestjs/common';
import {
  AppException,
  entityIdSchema,
  INTERCOM_TALK_CHUNK_MAX_BYTES,
  INTERCOM_TALK_SEQ_HEADER,
  INTERCOM_TALK_SEQ_MAX,
  intercomTalkIdSchema,
  MEDIA_CONTENT_TYPE,
  type IntercomStatus,
  type IntercomTalkStarted,
} from '@reflex/shared';
import type { Response } from 'express';
import { readRawBody } from '../../common/http/read-raw-body';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { RequireFeature, SessionOnly } from '../access/access.decorators';
import { RequirePermissions } from '../permissions/require-permissions.decorator';
import { IntercomMediaService } from './intercom-media.service';
import { IntercomMediaHub } from './media/intercom-media-hub';
import { IntercomTalks } from './talk/intercom-talks';

@Controller('intercom')
@RequireFeature('intercom')
export class IntercomController {
  constructor(
    private readonly media: IntercomMediaService,
    private readonly hub: IntercomMediaHub,
    private readonly talks: IntercomTalks,
  ) {}

  /**
   * Видео и звук терминала (ADR-0033, п. 2; шаг 175): кадры
   * `shared/intercom/media-frame.ts` — `init`, ключевой кадр, видео и звук,
   * heartbeat раз в 5 с. Отзыв права закрывает поток (как у мониторинга, ADR-0028).
   */
  @Get(':deviceId/media')
  @RequirePermissions('intercom.use')
  async stream(
    @Param('deviceId', new ZodValidationPipe(entityIdSchema)) deviceId: string,
    @Req() request: AuthenticatedRequest,
    @Res() response: Response,
  ): Promise<void> {
    const reservation = await this.media.admit(deviceId, request.user);
    // Клиент ушёл, пока шли проверки: 'close' уже был — зритель повис бы навсегда.
    if (request.destroyed || response.destroyed) {
      this.hub.release(reservation);
      return;
    }

    response.setHeader('Content-Type', MEDIA_CONTENT_TYPE);
    response.setHeader('Cache-Control', 'no-store');
    // Как у общего потока: без него nginx копит кадры в буфере.
    response.setHeader('X-Accel-Buffering', 'no');
    response.flushHeaders();
    request.socket.setTimeout(0);

    const viewerId = this.hub.attach(reservation, request.user.id, response);
    const cleanup = (): void => this.hub.detach(deviceId, viewerId, request.user.id);
    request.on('close', cleanup);
    response.on('error', cleanup);
  }

  /** Кто говорит через устройство, сколько смотрят видео, на связи ли (шаг 176). */
  @Get(':deviceId/status')
  @RequirePermissions('intercom.use')
  status(@Param('deviceId', new ZodValidationPipe(entityIdSchema)) deviceId: string): Promise<IntercomStatus> {
    return this.talks.status(deviceId);
  }

  /** Начать разговор (шаг 176): терминал открыл канал звука — `talkId` для кусков голоса. */
  @Post(':deviceId/talk')
  @RequirePermissions('intercom.use')
  start(
    @Param('deviceId', new ZodValidationPipe(entityIdSchema)) deviceId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<IntercomTalkStarted> {
    return this.talks.start(deviceId, request.user, request.session.tokenHash);
  }

  /**
   * Кусок голоса (~10 в секунду): сырое тело µ-law не больше 1600 байт, номер —
   * в `X-Seq`. Ни журнала, ни БД, ни лога на кусок. Владельца проверяет сервис:
   * адресат вызова говорит без права `intercom.use`.
   */
  @Post('talk/:talkId/audio')
  @SessionOnly()
  @HttpCode(HttpStatus.NO_CONTENT)
  async audio(
    @Param('talkId', new ZodValidationPipe(intercomTalkIdSchema)) talkId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    const seq = parseSeq(request.headers[INTERCOM_TALK_SEQ_HEADER.toLowerCase()]);
    const chunk = await readRawBody(
      request,
      INTERCOM_TALK_CHUNK_MAX_BYTES,
      () => new AppException('intercom.talkChunkTooLarge', { max: INTERCOM_TALK_CHUNK_MAX_BYTES }),
    );
    this.talks.push(talkId, request.user.id, seq, chunk);
  }

  @Delete('talk/:talkId')
  @RequirePermissions('intercom.use')
  @HttpCode(HttpStatus.NO_CONTENT)
  async stop(
    @Param('talkId', new ZodValidationPipe(intercomTalkIdSchema)) talkId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    await this.talks.stop(talkId, request.user.id);
  }
}

/** Целое без знака, без ведущих знаков; иначе — `common.validation`. */
function parseSeq(header: string | string[] | undefined): number {
  const text = typeof header === 'string' ? header.trim() : '';
  const seq = /^\d{1,10}$/.test(text) ? Number(text) : Number.NaN;
  if (!(seq <= INTERCOM_TALK_SEQ_MAX)) throw new AppException('common.validation');
  return seq;
}
