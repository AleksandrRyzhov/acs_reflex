import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../../generated/prisma/client';
import { createE2eDatabase, type E2eDatabase } from '../../testing/e2e-database';

/**
 * Инварианты моделей Event/EventOutbox (шаг 33).
 *
 * Тест требует поднятой БД: docker compose -f docker-compose.test.yml up -d --wait
 */
describe('Модели Event и EventOutbox', () => {
  let database: E2eDatabase;
  let prisma: PrismaClient;

  beforeAll(async () => {
    // Своя база файла, а не DATABASE_URL: тест пишет в неизменяемый журнал.
    database = await createE2eDatabase('event-models');
    prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: database.databaseUrl }) });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
    await database?.drop();
  });

  it('вставляет событие с personaId = null и заполненным снапшотом — журнал читаем после удаления персоны', async () => {
    const personaNameSnapshot = `Уволенный сотрудник ${Date.now()}`;

    const event = await prisma.event.create({
      data: {
        type: 'persona.deleted',
        summary: 'Персона удалена',
        personaId: null,
        personaNameSnapshot,
      },
    });

    expect(event.personaId).toBeNull();
    expect(event.personaNameSnapshot).toBe(personaNameSnapshot);
  });

  it('удаление пользователя не трогает событие: FK нет (ADR-0023, п. 6), снимки и actorUserId остаются', async () => {
    const login = `event-actor-${Date.now()}`;
    const user = await prisma.user.create({
      data: {
        login,
        passwordHash: 'irrelevant-for-this-test',
        displayName: 'Тестовый оператор',
      },
    });

    const event = await prisma.event.create({
      data: {
        type: 'user.created',
        summary: 'Пользователь создан',
        actorUserId: user.id,
        actorNameSnapshot: user.displayName,
        actorLoginSnapshot: user.login,
      },
    });

    await prisma.user.delete({ where: { id: user.id } });

    const reloaded = await prisma.event.findUniqueOrThrow({
      where: { occurredAt_id: { occurredAt: event.occurredAt, id: event.id } },
    });

    // Фильтр «действия оператора» работает и после его удаления.
    expect(reloaded.actorUserId).toBe(user.id);
    expect(reloaded.actorNameSnapshot).toBe('Тестовый оператор');
    expect(reloaded.actorLoginSnapshot).toBe(login);
  });

  it('eventId в outbox — без физического FK (шаг 42, ADR-0008): БД запись не отклоняет', async () => {
    // До шага 42 этот тест проверял, что БД отклоняет несуществующий
    // eventId через REFERENCES. Партиционирование events сделало такой
    // FK несовместимым с DROP PARTITION (см. комментарий у модели
    // EventOutbox в schema.prisma и ADR-0008) — ссылка стала "мягкой".
    // Целостность теперь обеспечивает транзакция AuditWriter.write
    // (шаг 35): обе строки пишутся вместе, и осиротевшего eventId
    // взяться неоткуда на практике, хотя формально БД его не запрещает.
    const outboxEntry = await prisma.eventOutbox.create({
      data: {
        eventId: 999_999_999_999n,
        occurredAt: new Date(),
        type: 'user.created',
      },
    });

    expect(outboxEntry.eventId).toBe(999_999_999_999n);

    await prisma.eventOutbox.delete({ where: { id: outboxEntry.id } });
  });

  it('запись в outbox с существующим eventId проходит и ссылается на событие', async () => {
    const event = await prisma.event.create({
      data: {
        type: 'user.created',
        summary: 'Пользователь создан',
      },
    });

    const outboxEntry = await prisma.eventOutbox.create({
      data: {
        eventId: event.id,
        occurredAt: event.occurredAt,
        type: 'user.created',
      },
    });

    expect(outboxEntry.id).toBeGreaterThan(0n);
    expect(outboxEntry.eventId).toBe(event.id);
  });
});
