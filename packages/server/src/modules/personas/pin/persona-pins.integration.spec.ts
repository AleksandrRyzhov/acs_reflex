import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { isAppException, normalizePersonaName, personaListQuerySchema, setPinSchema } from '@reflex/shared';
import type { PrismaClient, User } from '../../../../generated/prisma/client';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import type { OutboxPoker } from '../../../common/events/outbox-poker';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../../testing/e2e-database';
import { expectAppException } from '../../../testing/expect-app-exception';
import { TEST_PIN_MASTER_KEY } from '../../../testing/test-app-config';
import { AccessGroupsRepository } from '../../access-groups/access-groups.repository';
import { AuditWriter } from '../../audit/audit.writer';
import { PasswordService } from '../../auth/password.service';
import { DepartmentsRepository } from '../../departments/departments.repository';
import { PositionsRepository } from '../../positions/positions.repository';
import { PersonaCardsRepository } from '../cards/persona-cards.repository';
import { PersonaFilterService } from '../persona-filter.service';
import { PersonaHistoryRepository } from '../history/persona-history.repository';
import { PersonaHistoryWriter } from '../history/persona-history.writer';
import { PersonaLabelsLoader } from '../history/persona-labels';
import { PersonasRepository } from '../personas.repository';
import { PersonasService } from '../personas.service';
import { PersonaPlatesRepository } from '../plates/persona-plates.repository';
import { PersonaPinsRepository } from './persona-pins.repository';
import { PersonaPinsService } from './persona-pins.service';
import { PinCipher } from './pin-cipher';
import { PinKeyCheckService } from './pin-key-check.service';
import { expectRejects } from '../../../testing/expect-rejects';

/**
 * Шаг 67: пин-код на реальной БД. Главное — что пин не оседает ни в одной
 * колонке в открытом виде и что его уникальность держит индекс по HMAC.
 */
describe('Пин-код — правила целостности', () => {
  let database: IsolatedPrisma;
  let prisma: PrismaClient;
  let cipher: PinCipher;
  let pins: PersonaPinsService;
  let personas: PersonasService;
  let actor: User;
  let departmentId: string;
  let accessGroupId: string;

  beforeAll(async () => {
    database = await createIsolatedPrisma('persona-pins');
    prisma = database.prisma;

    const outbox: OutboxPoker = { poke: () => undefined };
    const domainEvents = new DomainEventsService();
    const personasRepository = new PersonasRepository();
    const pinsRepository = new PersonaPinsRepository();
    const departments = new DepartmentsRepository();
    cipher = new PinCipher(TEST_PIN_MASTER_KEY);

    const keyCheck = new PinKeyCheckService(prisma as never, pinsRepository, cipher);
    await keyCheck.check();

    pins = new PersonaPinsService(
      prisma as never,
      personasRepository,
      pinsRepository,
      keyCheck,
      cipher,
      new AuditWriter(),
      new PersonaHistoryWriter(),
      domainEvents,
      outbox,
    );
    personas = new PersonasService(
      prisma as never,
      personasRepository,
      departments,
      new AccessGroupsRepository(),
      new PositionsRepository(),
      new PersonaFilterService(departments),
      new PersonaCardsRepository(),
      new PersonaPlatesRepository(),
      pinsRepository,
      new AuditWriter(),
      new PersonaHistoryWriter(),
      new PersonaHistoryRepository(),
      new PersonaLabelsLoader(departments, new PositionsRepository(), new AccessGroupsRepository()),
      domainEvents,
      outbox,
    );

    actor = await prisma.user.create({
      data: {
        login: `actor-persona-pins-${Date.now()}`,
        passwordHash: await new PasswordService().hash('Passw0rd!'),
        displayName: 'Тестовый актёр',
        isActive: true,
        isSuperadmin: true,
      },
    });
    departmentId = (await prisma.department.create({ data: { name: 'Отдел' } })).id;
    accessGroupId = (await prisma.accessGroup.create({ data: { name: 'Группа', slot: 1 } })).id;
  });

  afterAll(async () => {
    await database?.close();
  });

  beforeEach(async () => {
    await prisma.eventOutbox.deleteMany();
    await prisma.event.deleteMany();
    await prisma.persona.deleteMany(); // пины уходят каскадом
  });

  let counter = 0;

  async function persona(lastName = 'Иванов'): Promise<string> {
    counter += 1;
    const name = { lastName, firstName: 'Иван', middleName: `Иванович${'А'.repeat(counter)}` };
    const created = await prisma.persona.create({
      data: { ...name, searchName: normalizePersonaName(name), departmentId, accessGroupId },
    });
    return created.id;
  }

  const pin = (value: string) => setPinSchema.parse({ pin: value });

  function pinEvents(personaId: string, type: 'persona.pinSet' | 'persona.pinCleared') {
    return prisma.event.count({ where: { personaId, type } });
  }

  it('пин-код не хранится и не журналируется в открытом виде', async () => {
    const id = await persona();
    await pins.set(id, pin('739148'), actor);
    expect(await pinEvents(id, 'persona.pinSet')).toBe(1);
    expect(await prisma.eventOutbox.count()).toBeGreaterThan(0);

    // Каждая небинарная колонка — приведённой к тексту: uuid, даты и числа тоже.
    const columns = await prisma.$queryRaw<Array<{ table_name: string; column_name: string }>>`
      SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = current_schema()
        AND table_name IN ('persona_pins', 'events', 'event_outbox')
        AND data_type <> 'bytea'
    `;
    expect(new Set(columns.map((c) => c.table_name))).toEqual(new Set(['persona_pins', 'events', 'event_outbox']));

    for (const { table_name, column_name } of columns) {
      // Имена — из information_schema, не из ввода: безопасно подставить как идентификаторы.
      const [row] = await prisma.$queryRawUnsafe<Array<{ n: number }>>(
        `SELECT count(*)::int AS n FROM "${table_name}" WHERE "${column_name}"::text LIKE '%739148%'`,
      );
      expect({ table_name, column_name, n: row!.n }).toEqual({ table_name, column_name, n: 0 });
    }

    const stored = await prisma.personaPin.findFirstOrThrow({ where: { personaId: id } });
    for (const bytes of [stored.cipherText, stored.cipherNonce, stored.cipherTag]) {
      expect(Buffer.from(bytes).indexOf(Buffer.from('739148', 'utf8'))).toBe(-1);
    }

    // И при этом строка — действительно этот пин этого сотрудника.
    const encrypted = {
      nonce: stored.cipherNonce,
      ciphertext: stored.cipherText,
      tag: stored.cipherTag,
      keyId: stored.keyId,
    };
    expect(cipher.decrypt(id, encrypted)).toBe('739148');
    expect(stored.keyId).toBe(cipher.keyId);
  });

  it('два сотрудника не могут иметь один пин — без указания владельца', async () => {
    const owner = await persona('Первов');
    const other = await persona('Второв');
    await pins.set(owner, pin('4321'), actor);

    try {
      await pins.set(other, pin('4321'), actor);
      throw new Error('expected persona.pinTaken');
    } catch (error) {
      expect(isAppException(error)).toBe(true);
      if (!isAppException(error)) return;
      expect(error.code).toBe('persona.pinTaken');
      expect(error.params).toBeUndefined();
      expect(error.fieldErrors?.pin).toBeDefined();
      const exposed = JSON.stringify({ message: error.message, fieldErrors: error.fieldErrors });
      expect(exposed).not.toContain(owner);
      expect(exposed).not.toContain('Первов');
      expect(exposed).not.toContain('4321');
    }
    expect(await prisma.personaPin.count({ where: { personaId: other } })).toBe(0);
  });

  it('параллельная установка одного пина двум сотрудникам — у второго pinTaken', async () => {
    const first = await persona('Первов');
    const second = await persona('Второв');

    const results = await Promise.allSettled([
      pins.set(first, pin('55667788'), actor),
      pins.set(second, pin('55667788'), actor),
    ]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(rejected).toHaveLength(1);
    expect(rejected[0]!.reason).toMatchObject({ code: 'persona.pinTaken' });
  });

  it('у сотрудника не больше одного пина', async () => {
    const id = await persona();
    const row = (value: string, slot: number) => {
      const encrypted = cipher.encrypt(id, value);
      return {
        personaId: id,
        slot,
        cipherNonce: new Uint8Array(encrypted.nonce),
        cipherText: new Uint8Array(encrypted.ciphertext),
        cipherTag: new Uint8Array(encrypted.tag),
        keyId: encrypted.keyId,
        lookupHmac: cipher.lookup(value),
      };
    };

    // slot = 2 отсекает CHECK.
    await expectRejects(async () => {
      await prisma.personaPin.create({ data: row('1111', 2) });
    });

    // Второй slot = 1 — уникальный индекс (persona_id, slot).
    await prisma.personaPin.create({ data: row('1111', 1) });
    await expectRejects(async () => {
      await prisma.personaPin.create({ data: row('2222', 1) });
    });
  });

  it('БД не принимает nonce и тег не той длины', async () => {
    const id = await persona();
    const encrypted = cipher.encrypt(id, '1111');
    const base = {
      personaId: id,
      cipherText: new Uint8Array(encrypted.ciphertext),
      keyId: encrypted.keyId,
      lookupHmac: cipher.lookup('1111'),
    };

    await expectRejects(async () => {
      await prisma.personaPin.create({
        data: { ...base, cipherNonce: new Uint8Array(11), cipherTag: new Uint8Array(encrypted.tag) },
      });
    });
    await expectRejects(async () => {
      await prisma.personaPin.create({
        data: { ...base, cipherNonce: new Uint8Array(encrypted.nonce), cipherTag: new Uint8Array(15) },
      });
    });
  });

  it('при смене пина старый освобождается', async () => {
    const first = await persona('Первов');
    const second = await persona('Второв');
    await pins.set(first, pin('1357'), actor);
    const before = await prisma.personaPin.findFirstOrThrow({ where: { personaId: first } });

    await pins.set(first, pin('2468'), actor);
    await pins.set(second, pin('1357'), actor);

    const after = await prisma.personaPin.findFirstOrThrow({ where: { personaId: first } });
    expect(after.lookupHmac).toBe(cipher.lookup('2468'));
    expect(after.setAt.getTime()).toBeGreaterThanOrEqual(before.setAt.getTime());
    expect(await prisma.personaPin.count()).toBe(2);
    expect(await pinEvents(first, 'persona.pinSet')).toBe(2);
  });

  it('повторная установка того же пина тому же сотруднику не пишет событие', async () => {
    const id = await persona();
    await pins.set(id, pin('9090'), actor);
    const before = await prisma.personaPin.findFirstOrThrow({ where: { personaId: id } });

    await pins.set(id, pin('9090'), actor);

    expect(await pinEvents(id, 'persona.pinSet')).toBe(1);
    const after = await prisma.personaPin.findFirstOrThrow({ where: { personaId: id } });
    expect(Buffer.from(after.cipherText).equals(Buffer.from(before.cipherText))).toBe(true);
  });

  it('hasPin в деталях и в списке', async () => {
    const withPin = await persona('Спином');
    const withoutPin = await persona('Безпина');
    await pins.set(withPin, pin('8080'), actor);

    expect((await personas.get(withPin)).hasPin).toBe(true);
    expect((await personas.get(withoutPin)).hasPin).toBe(false);

    const page = await personas.list(personaListQuerySchema.parse({}));
    const byId = new Map(page.items.map((item) => [item.id, item.hasPin]));
    expect(byId.get(withPin)).toBe(true);
    expect(byId.get(withoutPin)).toBe(false);
  });

  it('сброс удаляет пин и пишет событие; без пина — ничего не пишет', async () => {
    const id = await persona();
    await pins.clear(id, actor);
    expect(await pinEvents(id, 'persona.pinCleared')).toBe(0);

    await pins.set(id, pin('7777'), actor);
    await pins.clear(id, actor);

    expect(await prisma.personaPin.count({ where: { personaId: id } })).toBe(0);
    expect(await pinEvents(id, 'persona.pinCleared')).toBe(1);
  });

  it('мягкое удаление сотрудника освобождает пин и пишет persona.pinCleared', async () => {
    const leaver = await persona('Уволенный');
    const newcomer = await persona('Новичок');
    await pins.set(leaver, pin('246810'), actor);

    await personas.remove(leaver, actor);

    expect(await prisma.personaPin.count({ where: { personaId: leaver } })).toBe(0);
    expect(await pinEvents(leaver, 'persona.pinCleared')).toBe(1);
    await pins.set(newcomer, pin('246810'), actor);
  });

  it('удаление сотрудника без пина не пишет persona.pinCleared', async () => {
    const id = await persona();
    await personas.remove(id, actor);
    expect(await pinEvents(id, 'persona.pinCleared')).toBe(0);
  });

  it('установка пина удалённому сотруднику — 404', async () => {
    const id = await persona();
    await personas.remove(id, actor);

    await expectAppException(pins.set(id, pin('3030'), actor), 'common.notFound');
    await expectAppException(pins.clear(id, actor), 'common.notFound');
  });
});
