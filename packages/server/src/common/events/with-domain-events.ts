import type { PrismaService } from '../../database/prisma.service';
import type { TransactionClient } from '../../database/transaction.types';
import { DomainEventsService, type PendingDomainEvent } from './domain-events.service';
import type { OutboxPoker } from './outbox-poker';

/**
 * Открывает транзакцию и запускает всё, что обязано случиться строго
 * после её коммита — единственная такая точка в проекте (см. ADR-0006
 * и раздел «Единственная точка после коммита» в docs/plan/README.md):
 *
 *   - доменные события (шаг 37) — реакции внутри приложения в памяти;
 *   - `outbox.poke()` (шаг 39) — будит диспетчер SSE, если `AuditWriter.write`
 *     что-то записал в `event_outbox`.
 *
 * `fn` не вызывает emit сама, а возвращает список событий вместе
 * с результатом — эмиссия происходит здесь, снаружи `$transaction`, уже
 * после того, как Prisma подтвердила коммит. Вариант «сервис сам зовёт
 * emit после await this.prisma.$transaction(...)» — тот, который однажды
 * забудут (см. шаг 37); по той же причине через эту же функцию идёт и `poke()`
 * — раскладывать его по вызывающим сервисам означало бы завести второе
 * место, которое можно забыть.
 *
 * `poke()` вызывается безусловно, без проверки «а был ли `audit.write`
 * внутри `fn`»: он стоит одного `findMany` по (обычно пустой) таблице,
 * а флаг «была ли запись», проброшенный наружу транзакции, — это лишнее
 * состояние, которое можно рассинхронизировать. Лишний `poke()` безвреден,
 * пропущенный — нет.
 *
 * Не метод AuditWriter и не часть его интерфейса: аудит обязан писаться
 * *внутри* транзакции и получает tx, а всё это — обратное, ему прицельно
 * нужно оказаться *снаружи*. Общий вход усложнил бы сигнатуру ради экономии
 * одной обёртки, которая и так уже в одну функцию.
 *
 * `options.timeout` — предел интерактивной транзакции Prisma (по умолчанию
 * 5 с). Поднимают его только массовые операции (шаг 76), остальным хватает
 * умолчания.
 */
export async function withDomainEvents<T>(
  prisma: PrismaService,
  events: DomainEventsService,
  outbox: OutboxPoker,
  fn: (tx: TransactionClient) => Promise<{ result: T; events?: readonly PendingDomainEvent[] }>,
  options?: { timeout?: number },
): Promise<T> {
  const { result, events: pending } = await prisma.$transaction((tx) => fn(tx), options);

  if (pending && pending.length > 0) {
    events.emitAll(pending);
  }

  outbox.poke();

  return result;
}
