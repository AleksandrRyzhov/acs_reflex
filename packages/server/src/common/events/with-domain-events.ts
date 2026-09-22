import type { PrismaService } from '../../database/prisma.service';
import type { TransactionClient } from '../../database/transaction.types';
import { DomainEventsService, type PendingDomainEvent } from './domain-events.service';

/**
 * Открывает транзакцию и эмитит доменные события строго после её коммита.
 *
 * Единственный способ добавить эмиссию, который трудно забыть: `fn`
 * не вызывает emit сама, а возвращает список событий вместе с результатом —
 * эмиссия происходит здесь, снаружи `$transaction`, уже после того, как
 * Prisma подтвердила коммит. Вариант «сервис сам зовёт emit после await
 * this.prisma.$transaction(...)» — тот, который однажды забудут (см. шаг 37).
 *
 * Не метод AuditWriter и не часть его интерфейса: аудит обязан писаться
 * *внутри* транзакции и получает tx, а доменные события — обратное, им
 * прицельно нужно оказаться *снаружи*. Общий вход усложнил бы сигнатуру
 * ради экономии одной обёртки, которая и так уже в одну функцию.
 */
export async function withDomainEvents<T>(
  prisma: PrismaService,
  events: DomainEventsService,
  fn: (tx: TransactionClient) => Promise<{ result: T; events?: readonly PendingDomainEvent[] }>,
): Promise<T> {
  const { result, events: pending } = await prisma.$transaction((tx) => fn(tx));

  if (pending && pending.length > 0) {
    events.emitAll(pending);
  }

  return result;
}
