import { randomUUID } from 'node:crypto';
import { Controller, Get, Headers, Inject, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { type AuthenticatedRequest } from '../auth/session.guard';
import { SessionOnly } from '../access/access.decorators';
import { PermissionsService } from '../permissions/permissions.service';
import { OutboxDispatcher, type ReplayResult } from './outbox.dispatcher';
import { DEFAULT_SSE_HEARTBEAT_INTERVAL_MS, SSE_HEARTBEAT_INTERVAL_MS } from './sse.constants';
import { SseHub } from './sse.hub';

/**
 * Общий поток событий приложения.
 *
 * Только сессия, без `@RequirePermissions`: поток общий на всё приложение, а не
 * на один ресурс, и единого права у него нет — события фильтруются по правам
 * соединения внутри потока (OutboxDispatcher, шаг 39).
 */
@Controller('sse')
export class SseController {
  constructor(
    private readonly hub: SseHub,
    private readonly dispatcher: OutboxDispatcher,
    private readonly permissionsService: PermissionsService,
    @Inject(SSE_HEARTBEAT_INTERVAL_MS) private readonly heartbeatIntervalMs: number,
  ) {}

  @Get()
  @SessionOnly()
  async stream(
    @Req() request: AuthenticatedRequest,
    @Res() response: Response,
    @Headers('last-event-id') lastEventIdHeader: string | undefined,
  ): Promise<void> {
    const permissions = await this.permissionsService.getEffectivePermissions(request.user);

    // Догон (шаг 40) — до регистрации в hub: replay() и live-рассылка
    // диспетчера не должны конкурировать за одни и те же записи, пока
    // мы не знаем, что именно уже попало в ответ на Last-Event-ID.
    //
    // Заголовка нет вовсе → обычное новое подключение, без истории.
    // Заголовок есть, но не парсится (клиент из прошлой жизни процесса,
    // подделанное значение) → сразу resyncRequired, без похода в БД —
    // такой Last-Event-ID не мог быть выдан этим сервером.
    let lastEventId: bigint | undefined;
    let replay: ReplayResult | undefined;
    if (lastEventIdHeader !== undefined) {
      lastEventId = parseLastEventId(lastEventIdHeader);
      replay = lastEventId === undefined
        ? { kind: 'resyncRequired' }
        : await this.dispatcher.replay(lastEventId, permissions);
    }

    // Регистрация — до заголовков: при превышении лимита hub бросает
    // AppException, и он должен уйти обычным JSON-ответом через
    // AllExceptionsFilter, а не попыткой записи в уже открытый поток.
    //
    // minBroadcastId — максимальный id, реально попавший в ответ replay(),
    // а не сам lastEventId клиента: replay() мог найти и уже отдать записи
    // с id больше lastEventId (включая самую свежую на момент своего
    // запроса) — если оставить порог равным lastEventId, broadcast()
    // диспетчера пропустит их фильтр и пришлёт клиенту второй раз.
    // messages отсортированы по id (replay()), последний — наибольший.
    const replayedUpTo = replay?.kind === 'ok' ? replay.messages.at(-1)?.id : undefined;
    const minBroadcastId = replayedUpTo !== undefined ? BigInt(replayedUpTo) : (lastEventId ?? 0n);

    const connectionId = randomUUID();
    this.hub.register({
      id: connectionId,
      userId: request.user.id,
      permissions,
      response,
      connectedAt: new Date(),
      minBroadcastId,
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

    if (replay) this.writeReplay(response, replay);

    const heartbeat = setInterval(() => {
      // Именованное событие, а не SSE-комментарий (`:\n\n`): комментарии
      // не порождают в EventSource API никаких колбэков, и клиентский
      // watchdog (шаг 41) не смог бы отличить их от тишины на мёртвом
      // соединении. Без `id:` — heartbeat не должен сдвигать Last-Event-ID
      // и участвовать в догоне (шаг 40). См. ADR-0007.
      response.write('event: sse.heartbeat\ndata: {}\n\n');
    }, this.heartbeatIntervalMs);

    const cleanup = (): void => {
      clearInterval(heartbeat);
      this.hub.unregister(connectionId);
    };

    request.on('close', cleanup);
    response.on('error', cleanup);
  }

  /** Пишет догон в уже открытый поток: сообщения по порядку, либо один кадр resyncRequired при переполнении. */
  private writeReplay(response: Response, replay: ReplayResult): void {
    if (replay.kind === 'resyncRequired') {
      // Без строки `id:` — EventSource в браузере не обновляет свой
      // lastEventId на этот кадр (спецификация SSE), поэтому следующий
      // reconnect снова пришлёт тот же устаревший Last-Event-ID и снова
      // получит resyncRequired. Это не дыра и не зацикливание с потерей
      // данных: клиент (шаг 41) сбрасывает кэш целиком на каждый такой кадр.
      response.write(`event: sse.resyncRequired\ndata: {}\n\n`);
      return;
    }

    for (const message of replay.messages) {
      response.write(`id: ${message.id}\nevent: ${message.type}\ndata: ${JSON.stringify(message.entityIds)}\n\n`);
    }
  }
}

/**
 * Разбирает заголовок Last-Event-ID в BigInt id записи event_outbox.
 *
 * undefined — значение не похоже на id, который мог выдать event_outbox
 * (не число, отрицательное, пустая строка): вызывающий код трактует это
 * как resyncRequired, а не как отсутствие заголовка (тот проверяется отдельно).
 */
function parseLastEventId(header: string): bigint | undefined {
  if (!/^\d+$/.test(header)) return undefined;
  try {
    return BigInt(header);
  } catch {
    return undefined;
  }
}
