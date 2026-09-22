import { randomUUID } from 'node:crypto';
import { Controller, Get, Inject, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { SessionGuard, type AuthenticatedRequest } from '../auth/session.guard';
import { PermissionsService } from '../permissions/permissions.service';
import { SharedStream } from './shared-stream.decorator';
import { DEFAULT_SSE_HEARTBEAT_INTERVAL_MS, SSE_HEARTBEAT_INTERVAL_MS } from './sse.constants';
import { SseHub } from './sse.hub';

/**
 * Общий поток событий приложения.
 *
 * `@RequirePermissions` здесь намеренно нет — см. `SharedStream`.
 * Соединение живёт, пока клиент его держит: доставки событий ещё нет
 * (шаг 39), только heartbeat, чтобы прокси не считал поток мёртвым.
 */
@Controller('sse')
export class SseController {
  constructor(
    private readonly hub: SseHub,
    private readonly permissionsService: PermissionsService,
    @Inject(SSE_HEARTBEAT_INTERVAL_MS) private readonly heartbeatIntervalMs: number,
  ) {}

  @Get()
  @UseGuards(SessionGuard)
  @SharedStream()
  async stream(@Req() request: AuthenticatedRequest, @Res() response: Response): Promise<void> {
    const permissions = await this.permissionsService.getEffectivePermissions(request.user);

    // Регистрация — до заголовков: при превышении лимита hub бросает
    // AppException, и он должен уйти обычным JSON-ответом через
    // AllExceptionsFilter, а не попыткой записи в уже открытый поток.
    const connectionId = randomUUID();
    this.hub.register({
      id: connectionId,
      userId: request.user.id,
      permissions,
      response,
      connectedAt: new Date(),
    });

    response.setHeader('Content-Type', 'text/event-stream');
    response.setHeader('Cache-Control', 'no-cache');
    response.setHeader('Connection', 'keep-alive');
    // Без этого заголовка nginx (шаг 82) буферизует поток, и события
    // приходят пачками с задержкой вместо мгновенной доставки.
    response.setHeader('X-Accel-Buffering', 'no');
    response.flushHeaders();

    // Express обрывает ответ по таймауту (по умолчанию 2 минуты);
    // SSE-соединение живёт часами, поэтому таймаут отключается явно.
    request.socket.setTimeout(0);

    const heartbeat = setInterval(() => {
      // Комментарий SSE (строка, начинающаяся с `:`) — часть протокола,
      // клиент его игнорирует, но соединение остаётся активным для прокси.
      response.write(':\n\n');
    }, this.heartbeatIntervalMs);

    const cleanup = (): void => {
      clearInterval(heartbeat);
      this.hub.unregister(connectionId);
    };

    request.on('close', cleanup);
    response.on('error', cleanup);
  }
}
