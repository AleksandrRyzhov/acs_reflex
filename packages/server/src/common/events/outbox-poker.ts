/**
 * Узкий порт для пробуждения диспетчера outbox после коммита.
 *
 * Интерфейс, а не прямой импорт OutboxDispatcher: common/ не должен
 * зависеть от feature-модуля modules/sse/. Реализует его OutboxDispatcher
 * (шаг 39); в unit-тестах подставляется заглушка.
 */
export interface OutboxPoker {
  poke(): void;
}

/** Токен DI — интерфейс в рантайме не существует, инжектить по нему нельзя. */
export const OUTBOX_POKER = 'OUTBOX_POKER';
