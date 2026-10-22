import { randomUUID } from 'node:crypto';
import { Controller, Get, Headers, Query, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { AppException, type Permission } from '@reflex/shared';
import { SessionCacheService } from '../auth/session-cache.service';
import { type AuthenticatedRequest } from '../auth/session.guard';
import { SessionOnly } from '../access/access.decorators';
import { PermissionsService } from '../permissions/permissions.service';
import { OutboxDispatcher, type ReplayResult } from './outbox.dispatcher';
import { outboxFrame, SseHub } from './sse.hub';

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
    private readonly sessions: SessionCacheService,
  ) {}

  @Get()
  @SessionOnly()
  async stream(
    @Req() request: AuthenticatedRequest,
    @Res() response: Response,
    @Headers('last-event-id') lastEventIdHeader: string | undefined,
    @Query('lastEventId') lastEventIdQuery: unknown,
  ): Promise<void> {
    // Тот же id параметром запроса (шаг 199): `EventSource` не даёт задать
    // заголовок при создании, а вкладка, принявшая поток у закрытой (один
    // поток на браузер), продолжает с последнего id, который ей переслали.
    // Заголовок важнее: его ставит сам браузер при авто-переподключении, и он
    // новее id в адресе. Не строка (`?lastEventId=a&lastEventId=b`) — как мусор.
    const lastEventIdHeaderOrQuery = lastEventIdHeader ?? queryLastEventId(lastEventIdQuery);

    // Догон (шаг 40) — до регистрации в hub: replay() и live-рассылка
    // диспетчера не должны конкурировать за одни и те же записи, пока
    // мы не знаем, что именно уже попало в ответ на Last-Event-ID.
    //
    // Заголовка нет вовсе → обычное новое подключение, без истории.
    // Заголовок есть, но не парсится (клиент из прошлой жизни процесса,
    // подделанное значение) → сразу resyncRequired, без похода в БД —
    // такой Last-Event-ID не мог быть выдан этим сервером.
    const lastEventId = lastEventIdHeaderOrQuery === undefined ? undefined : parseLastEventId(lastEventIdHeaderOrQuery);

    // Права, догон и сессия читаются с ожиданиями, а регистрация — после них.
    // Отзыв прав или сессии в эти миллисекунды не нашёл бы соединения в
    // реестре, и оно прожило бы со старыми правами до переподключения. Поэтому
    // счётчик отзывов сверяется до и после: изменился — всё перечитывается.
    // Сессия перепроверяется всегда (обычно — попадание в кэш): отзыв мог
    // случиться и между SessionGuard и этой строкой. После последней
    // проверки до регистрации ожиданий нет — щели не остаётся.
    let permissions: ReadonlySet<Permission>;
    let replay: ReplayResult | undefined;
    for (;;) {
      const epoch = this.hub.revocationEpoch();
      permissions = await this.permissionsService.getEffectivePermissions(request.user);
      replay = undefined;
      if (lastEventIdHeaderOrQuery !== undefined) {
        replay =
          lastEventId === undefined ? { kind: 'resyncRequired' } : await this.dispatcher.replay(lastEventId, permissions);
      }
      const session = await this.sessions.getSession(request.session.tokenHash);
      if (!session || session.expiresAt.getTime() <= Date.now()) throw new AppException('auth.sessionExpired');
      if (this.hub.revocationEpoch() === epoch) break;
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
      sessionTokenHash: request.session.tokenHash,
      sessionExpiresAt: request.session.expiresAt,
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

    // Heartbeat (ADR-0007) и проверку срока сессии пишет один таймер на все
    // потоки — SseConnectionKeeper (шаг 193), а не таймер на соединение.
    const cleanup = (): void => {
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

    // Одной записью: до 500 кадров — один системный вызов, а не пятьсот (шаг 193).
    if (replay.messages.length > 0) response.write(replay.messages.map(outboxFrame).join(''));
  }
}

/** `?lastEventId=` (шаг 199): нет — `undefined`; не одна строка (повтор параметра) — пустая, то есть мусор. */
function queryLastEventId(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  return typeof value === 'string' ? value : '';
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
