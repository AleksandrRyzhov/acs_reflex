import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { AppException, type Permission } from '@reflex/shared';
import type { Response } from 'express';

/** Одно активное подключение к общему потоку. */
export interface SseConnection {
  readonly id: string;
  readonly userId: string;
  /** Эффективные права на момент подключения — фильтрация событий на шаге 39. */
  readonly permissions: ReadonlySet<Permission>;
  readonly response: Response;
  readonly connectedAt: Date;
}

/** Соединений с одного пользователя — несколько вкладок нормальны, сотня нет. */
const MAX_CONNECTIONS_PER_USER = 10;

/** Соединений всего — Pi обслуживает 1–7 одновременных пользователей, запас на порядок. */
const MAX_TOTAL_CONNECTIONS = 100;

/**
 * Реестр активных SSE-подключений.
 *
 * Общий поток на всё приложение (см. `docs/plan/README.md#sse`): браузер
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
   * Рассылка события подключениям. Пока заглушка без фильтрации по правам
   * и без реального содержимого — наполняется на шаге 39 (OutboxDispatcher).
   */
  broadcast(): void {
    // Намеренно пусто до шага 39.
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
