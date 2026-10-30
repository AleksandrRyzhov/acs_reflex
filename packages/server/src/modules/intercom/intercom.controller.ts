import { Controller, Get, Param, Req, Res } from '@nestjs/common';
import { entityIdSchema, MEDIA_CONTENT_TYPE } from '@reflex/shared';
import type { Response } from 'express';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedRequest } from '../auth/session.guard';
import { RequirePermissions } from '../permissions/require-permissions.decorator';
import { IntercomMediaService } from './intercom-media.service';
import { IntercomMediaHub } from './media/intercom-media-hub';

@Controller('intercom')
export class IntercomController {
  constructor(
    private readonly media: IntercomMediaService,
    private readonly hub: IntercomMediaHub,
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
    const cleanup = (): void => this.hub.detach(deviceId, viewerId);
    request.on('close', cleanup);
    response.on('error', cleanup);
  }
}
