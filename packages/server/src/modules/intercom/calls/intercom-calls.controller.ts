import { Controller, Get, HttpCode, HttpStatus, Param, Post, Req, Res } from '@nestjs/common';
import { MEDIA_CONTENT_TYPE, intercomCallIdSchema, type IncomingCallView, type UserIntercomNumber } from '@reflex/shared';
import type { Response } from 'express';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import { RequireFeature, SessionOnly } from '../../access/access.decorators';
import type { AuthenticatedRequest } from '../../auth/session.guard';
import { IntercomMediaService } from '../intercom-media.service';
import { IntercomMediaHub } from '../media/intercom-media-hub';
import { IntercomNumbersService } from '../numbers/intercom-numbers.service';
import { IntercomCalls } from './intercom-calls';

/** Вызов по номеру (шаг 215). Адресат проверяется в сервисе: права `intercom.use` не нужны. */
@Controller('intercom/calls')
@RequireFeature('intercom')
export class IntercomCallsController {
  constructor(
    private readonly calls: IntercomCalls,
    private readonly mediaService: IntercomMediaService,
    private readonly hub: IntercomMediaHub,
    private readonly numbers: IntercomNumbersService,
  ) {}

  @Get('mine')
  @SessionOnly()
  mine(@Req() request: AuthenticatedRequest): IncomingCallView[] {
    return this.calls.mine(request.user);
  }

  /**
   * Номера, где пользователь адресат (шаг 179): меню показывает кнопку
   * уведомлений о вызовах только им. Свои — без `users.view`.
   */
  @Get('my-numbers')
  @SessionOnly()
  myNumbers(@Req() request: AuthenticatedRequest): Promise<UserIntercomNumber[]> {
    return this.numbers.numbersOfUser(request.user.id);
  }

  @Post(':callId/answer')
  @SessionOnly()
  answer(
    @Param('callId', new ZodValidationPipe(intercomCallIdSchema)) callId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ talkId: string }> {
    return this.calls.answer(callId, request.user, request.session.tokenHash);
  }

  @Post(':callId/decline')
  @SessionOnly()
  @HttpCode(HttpStatus.NO_CONTENT)
  decline(
    @Param('callId', new ZodValidationPipe(intercomCallIdSchema)) callId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.calls.decline(callId, request.user);
  }

  @Post(':callId/hangup')
  @SessionOnly()
  @HttpCode(HttpStatus.NO_CONTENT)
  hangUp(
    @Param('callId', new ZodValidationPipe(intercomCallIdSchema)) callId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.calls.hangUp(callId, request.user);
  }

  @Post(':callId/door')
  @SessionOnly()
  @HttpCode(HttpStatus.NO_CONTENT)
  door(
    @Param('callId', new ZodValidationPipe(intercomCallIdSchema)) callId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<void> {
    return this.calls.door(callId, request.user);
  }

  /** Видео терминала этого вызова. До ответа — без звука. Чужой вызов — 404 до заголовков. */
  @Get(':callId/media')
  @SessionOnly()
  async media(
    @Param('callId', new ZodValidationPipe(intercomCallIdSchema)) callId: string,
    @Req() request: AuthenticatedRequest,
    @Res() response: Response,
  ): Promise<void> {
    const opened = this.calls.prepareMedia(callId, request.user);
    const reservation = await this.mediaService.admit(opened.deviceId, request.user, { journal: false });
    if (request.destroyed || response.destroyed) {
      this.hub.release(reservation);
      return;
    }

    response.setHeader('Content-Type', MEDIA_CONTENT_TYPE);
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Accel-Buffering', 'no');
    response.flushHeaders();
    request.socket.setTimeout(0);

    const viewerId = this.hub.attach(reservation, request.user.id, response, opened.hearsAudio);
    let gone = false;
    const finish = (): void => {
      if (gone) return;
      gone = true;
      this.calls.releaseMedia(callId, viewerId);
      this.hub.detach(opened.deviceId, viewerId, request.user.id);
      if (request.destroyed || response.destroyed) return;
      try {
        response.end();
      } catch {
        // клиент уже оборвал соединение
      }
    };
    this.calls.trackMedia(callId, request.user.id, viewerId, finish);
    request.on('close', finish);
    response.on('error', finish);
  }
}
