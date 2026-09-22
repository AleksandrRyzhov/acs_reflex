import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../../generated/prisma/client';

/**
 * Инварианты моделей Event/EventOutbox (шаг 33).
 *
 * Тест требует поднятой БД: docker compose up -d
 */
describe('Модели Event и EventOutbox', () => {
  let prisma: PrismaClient;

  beforeAll(() => {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error('DATABASE_URL не задан — скопируйте .env.example в .env');
    }
    prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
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

  it('удаление пользователя обнуляет actorUserId, но не удаляет событие и не стирает actorNameSnapshot', async () => {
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
      where: { id_occurredAt: { id: event.id, occurredAt: event.occurredAt } },
    });

    expect(reloaded.actorUserId).toBeNull();
    expect(reloaded.actorNameSnapshot).toBe('Тестовый оператор');
    expect(reloaded.actorLoginSnapshot).toBe(login);
  });

  it('отклоняет запись в outbox с несуществующим eventId', async () => {
    await expect(async () => {
      await prisma.eventOutbox.create({
        data: {
          eventId: 'nonexistent-event-id',
          occurredAt: new Date(),
          type: 'user.created',
        },
      });
    }).toThrow();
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
        type: event.type,
      },
    });

    expect(outboxEntry.id).toBeGreaterThan(0n);
    expect(outboxEntry.eventId).toBe(event.id);
  });
});
