import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { PrismaClient } from '../../../../generated/prisma/client';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../../testing/e2e-database';
import { expectRejects } from '../../../testing/expect-rejects';
import { IntercomMissedCallsRepository } from './intercom-missed-calls.repository';

/**
 * Пропущенные вызовы (шаг 217) — ограничения напрямую в БД, мимо кода движка.
 */
describe('пропущенные вызовы домофона — ограничения БД', () => {
  let database: IsolatedPrisma;
  let prisma: PrismaClient;
  const repository = new IntercomMissedCallsRepository();

  beforeAll(async () => {
    database = await createIsolatedPrisma('intercom-missed');
    prisma = database.prisma;
  });

  afterAll(async () => {
    await database?.close();
  });

  async function user(login: string): Promise<string> {
    return (await prisma.user.create({ data: { login, passwordHash: 'x', displayName: login, isActive: true } })).id;
  }

  async function device(name: string): Promise<string> {
    return (await prisma.device.create({ data: { name, catalogModel: 'iflow.f-kd-3323pmc' } })).id;
  }

  function row(overrides: Record<string, unknown> = {}) {
    return {
      id: crypto.randomUUID(),
      occurredAt: new Date(),
      deviceNameSnapshot: 'Вход в цех',
      numberSnapshot: '5',
      numberNameSnapshot: 'Начальник производства',
      origin: 'sip',
      reason: 'noAnswer',
      ringSeconds: 58,
      hasSnapshot: true,
      ...overrides,
    };
  }

  it('CHECK причины и источника', async () => {
    await prisma.intercomMissedCall.create({ data: row() });
    await prisma.intercomMissedCall.create({ data: row({ origin: 'center', reason: 'cancelled', numberSnapshot: '' }) });
    for (const reason of ['allDeclined', 'unavailable']) await prisma.intercomMissedCall.create({ data: row({ reason }) });

    const badReason = await expectRejects(() => prisma.intercomMissedCall.create({ data: row({ reason: 'busy' }) }));
    expect(String(badReason)).toContain('intercom_missed_calls_reason');
    const badOrigin = await expectRejects(() => prisma.intercomMissedCall.create({ data: row({ origin: 'isapi' }) }));
    expect(String(badOrigin)).toContain('intercom_missed_calls_origin');
    await expectRejects(() => prisma.intercomMissedCall.create({ data: row({ ringSeconds: -1 }) }));
    await expectRejects(() => prisma.intercomMissedCall.create({ data: row({ numberSnapshot: '05' }) }));
  });

  it('удаление учётной записи убирает её из адресатов', async () => {
    const anna = await user('missed-anna');
    const boris = await user('missed-boris');
    const id = crypto.randomUUID();
    await repository.insert(prisma, {
      id,
      occurredAt: new Date(),
      deviceId: await device('Проходная'),
      deviceName: 'Проходная',
      numberId: null,
      number: '5',
      numberName: 'Начальник',
      origin: 'sip',
      reason: 'noAnswer',
      ringSeconds: 10,
      hasSnapshot: false,
      recipientIds: [anna, boris],
    });
    await prisma.user.delete({ where: { id: anna } });
    const recipients = await prisma.intercomMissedCallRecipient.findMany({ where: { missedCallId: id } });
    expect(recipients.map((item) => item.userId)).toEqual([boris]);
    expect(await prisma.intercomMissedCall.count({ where: { id } })).toBe(1);
  });

  it('удаление номера оставляет снимки номера и названия', async () => {
    const number = await prisma.intercomNumber.create({ data: { number: '42', name: 'Склад' } });
    const deviceId = await device('Склад, ворота');
    const id = crypto.randomUUID();
    await repository.insert(prisma, {
      id,
      occurredAt: new Date(),
      deviceId,
      deviceName: 'Склад, ворота',
      numberId: number.id,
      number: '42',
      numberName: 'Склад',
      origin: 'center',
      reason: 'unavailable',
      ringSeconds: 0,
      hasSnapshot: true,
      recipientIds: [],
    });
    await prisma.intercomNumber.delete({ where: { id: number.id } });
    await prisma.device.delete({ where: { id: deviceId } });
    expect(await prisma.intercomMissedCall.findUniqueOrThrow({ where: { id } })).toMatchObject({
      numberId: null,
      numberSnapshot: '42',
      numberNameSnapshot: 'Склад',
      deviceId: null,
      deviceNameSnapshot: 'Склад, ворота',
      hasSnapshot: true,
    });
  });

  it('пропавшие за время звонка устройство, номер и адресат не роняют запись', async () => {
    const id = crypto.randomUUID();
    await repository.insert(prisma, {
      id,
      occurredAt: new Date(),
      deviceId: crypto.randomUUID(),
      deviceName: 'Удалён',
      numberId: crypto.randomUUID(),
      number: '7',
      numberName: 'Удалён',
      origin: 'sip',
      reason: 'cancelled',
      ringSeconds: 3,
      hasSnapshot: false,
      recipientIds: [crypto.randomUUID()],
    });
    const stored = await prisma.intercomMissedCall.findUniqueOrThrow({ where: { id }, include: { recipients: true } });
    expect(stored).toMatchObject({ deviceId: null, numberId: null, recipients: [] });
  });
});
