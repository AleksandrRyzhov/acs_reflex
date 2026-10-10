import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import {
  AppException,
  EVENT_CATALOG,
  visibleEventTypes,
  type EventType,
  type Permission,
  type TransientEventType,
} from '@reflex/shared';
import type { Response } from 'express';

/** Одно активное подключение к общему потоку. */
export interface SseConnection {
  readonly id: string;
  readonly userId: string;
  /** Эффективные права на момент подключения — фильтрация событий на шаге 39. */
  readonly permissions: ReadonlySet<Permission>;
  readonly response: Response;
  readonly connectedAt: Date;
  /**
   * Порог дедупликации на стыке догона и потока (шаг 40): broadcast()
   * не отправляет этому соединению сообщения с id ≤ этого значения — они
   * уже либо попали в ответ replay(), либо покрыты им по построению.
   * Без порога событие, записанное ровно во время выполнения replay(),
   * могло бы прийти клиенту дважды: один раз из replay(), второй раз
   * из broadcast() диспетчера, который не знает, что догон уже идёт.
   * `0n` для соединений без Last-Event-ID — ничего не отсекает.
   */
  readonly minBroadcastId: bigint;
}

/**
 * Сообщение для рассылки клиентам.
 *
 * Только тип события и идентификаторы затронутых сущностей — клиент в ответ
 * вызывает invalidateQueries (запрет на setQueryData в CLAUDE.md), содержимое
 * записи ему не нужно. `id` — идентификатор записи `event_outbox`: на нём
 * строится Last-Event-ID (шаг 40), закладывается уже сейчас.
 */
export interface OutboxMessage {
  readonly id: string;
  readonly type: EventType;
  readonly entityIds: Readonly<Record<string, string>>;
}

/** Соединений с одного пользователя — несколько вкладок нормальны, сотня нет. */
const MAX_CONNECTIONS_PER_USER = 10;

/** Соединений всего — Pi обслуживает 1–7 одновременных пользователей, запас на порядок. */
const MAX_TOTAL_CONNECTIONS = 100;

/**
 * Реестр активных SSE-подключений.
 *
 * Общий поток на всё приложение (см. `docs/modules/journal-sse.md`): браузер
 * держит не более 6 HTTP/1.1-соединений на домен, поток на каждый ресурс
 * исчерпал бы лимит и заблокировал обычные запросы.
 *
 * Главное требование — не течь: процесс на Pi с 4 ГБ памяти работает
 * неделями, и любое соединение, не удалённое из реестра при закрытии,
 * — это утечка, которая проявится у заказчика, а не в тестах.
 */
@Injectable()
export class SseHub implements OnModuleDestroy {
  private readonly connections = new Map<string, SseConnection>();

  register(connection: SseConnection): void {
    if (this.connections.size >= MAX_TOTAL_CONNECTIONS) {
      throw new AppException('sse.tooManyConnections');
    }

    const perUser = this.countByUser(connection.userId);
    if (perUser >= MAX_CONNECTIONS_PER_USER) {
      throw new AppException('sse.tooManyConnections');
    }

    this.connections.set(connection.id, connection);
  }

  unregister(id: string): void {
    this.connections.delete(id);
  }

  count(): number {
    return this.connections.size;
  }

  /**
   * Рассылка сообщения всем подключениям, которым позволено видеть его тип
   * (`visibleEventTypes` — тот же каталог прав, что и у журнала событий,
   * шаг 34). Сбой записи в одно соединение не должен прерывать рассылку
   * остальным: сеть у одного клиента не связана с остальными.
   *
   * `late` — запись с id меньше уже разосланных (заполненный пропуск, см.
   * OutboxDispatcher): порог `minBroadcastId` её не отсекает. Догон мог её не
   * застать — она закоммичена позже, — а повтор безвреден: клиент лишь ещё
   * раз инвалидирует запросы.
   */
  broadcast(message: OutboxMessage, options: { readonly late?: boolean } = {}): void {
    if (this.connections.size === 0) return;

    const payload = `id: ${message.id}\nevent: ${message.type}\ndata: ${JSON.stringify(message.entityIds)}\n\n`;

    for (const connection of this.connections.values()) {
      if (!visibleEventTypes(connection.permissions).includes(message.type)) continue;
      if (!options.late && BigInt(message.id) <= connection.minBroadcastId) continue;

      try {
        connection.response.write(payload);
      } catch {
        // Соединение уже мертво — 'close' на request его уберёт из реестра;
        // рассылку остальным это падение прерывать не должно.
      }
    }
  }

  /**
   * Транзитный кадр (шаг 95, ADR-0013): без строки `id:` — браузер не
   * сдвигает Last-Event-ID, кадр не участвует в догоне и не отсекается
   * порогом `minBroadcastId` (он про записи outbox). Фильтр по правам —
   * тот же, что у `broadcast()`.
   *
   * Напрямую не вызывается: сигналы идут через `TransientEventsPublisher`,
   * который держит троттлинг. Служебные `sse.heartbeat`/`sse.resyncRequired`
   * адресны одному соединению и пишутся `SseController` сам.
   */
  broadcastTransient(type: TransientEventType, data: Readonly<Record<string, string>>): void {
    if (this.connections.size === 0) return;

    const payload = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;

    for (const connection of this.connections.values()) {
      if (!connection.permissions.has(EVENT_CATALOG[type].requiredPermission)) continue;

      try {
        connection.response.write(payload);
      } catch {
        // Как в broadcast(): мёртвое соединение уберёт 'close'.
      }
    }
  }

  /** Соединения конкретного пользователя — нужны при отзыве прав (см. OutboxDispatcher). */
  connectionsOf(userId: string): SseConnection[] {
    return [...this.connections.values()].filter((connection) => connection.userId === userId);
  }

  /**
   * Разрывает соединение: клиент получит конец потока и переподключится
   * заново — уже с актуальными правами (SseController перечитывает их
   * при каждом новом подключении). Используется при немедленном отзыве прав.
   */
  disconnect(id: string): void {
    const connection = this.connections.get(id);
    if (!connection) return;

    connection.response.end();
    this.connections.delete(id);
  }

  private countByUser(userId: string): number {
    let count = 0;
    for (const connection of this.connections.values()) {
      if (connection.userId === userId) count += 1;
    }
    return count;
  }

  /**
   * Закрывает все соединения при остановке приложения.
   *
   * Клиент должен получить конец потока и переподключиться к новому
   * процессу, а не висеть на сокете мёртвого. Без этого `systemctl restart`
   * оставляет вкладки с неработающим SSE до перезагрузки страницы вручную.
   */
  onModuleDestroy(): void {
    for (const connection of this.connections.values()) {
      connection.response.end();
    }
    this.connections.clear();
  }
}
