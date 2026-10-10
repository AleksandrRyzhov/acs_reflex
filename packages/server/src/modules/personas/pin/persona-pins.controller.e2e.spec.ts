import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { ErrorResponse, PersonaDetail, PersonaListPage } from '@reflex/shared';
import { PrismaService } from '../../../database/prisma.service';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { PersonaPinsRepository } from './persona-pins.repository';
import { PIN_TAKEN_LIMIT } from './persona-pins.service';
import { PIN_CIPHER, type PinCipher } from './pin-cipher';
import { PinKeyCheckService } from './pin-key-check.service';

/** Поля строки persona_pins и сам пин — ни одно не должно появиться в ответах API. */
const FORBIDDEN_KEYS = ['pin', 'pins', 'cipherNonce', 'cipherText', 'cipherTag', 'keyId', 'lookupHmac'];

function collectKeys(value: unknown, keys = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, keys);
  } else if (value !== null && typeof value === 'object') {
    for (const [key, nested] of Object.entries(value)) {
      keys.add(key);
      collectKeys(nested, keys);
    }
  }
  return keys;
}

describe('PersonaPinsController (e2e)', () => {
  let e2e: E2eApp;
  let admin: E2eClient;
  let keyCheck: PinKeyCheckService;
  let departmentId: string;
  let accessGroupId: string;

  beforeAll(async () => {
    e2e = await createE2eApp('persona-pins', {
      // Настоящий PinKeyCheckService, но со ссылкой на экземпляр: тесту нужно
      // вызвать check() после подготовки данных.
      override: (builder) =>
        builder.overrideProvider(PinKeyCheckService).useFactory({
          factory: (prisma: PrismaService, pins: PersonaPinsRepository, cipher: PinCipher) =>
            (keyCheck = new PinKeyCheckService(prisma, pins, cipher)),
          inject: [PrismaService, PersonaPinsRepository, PIN_CIPHER],
        }),
    });
    admin = e2e.superadmin();

    departmentId = (await admin.post<{ id: string }>('/departments', { name: 'Отдел', parentId: null })).body.id;
    accessGroupId = (
      await admin.post<{ id: string }>('/access-groups', { name: 'Группа', description: null, items: [] })
    ).body.id;
  });

  afterAll(async () => {
    await e2e?.close();
  });

  async function createPersona(lastName: string): Promise<string> {
    const res = await admin.post<PersonaDetail>('/personas', {
      lastName,
      firstName: 'Иван',
      middleName: null,
      departmentId,
      accessGroupId,
    });
    expect(res.status).toBe(201);
    return res.body.id;
  }

  it('без personas.update — 403', async () => {
    const id = await createPersona('Безправов');
    const viewer = await e2e.operator(['personas.view']);

    expect((await viewer.put(`/personas/${id}/pin`, { pin: '1234' })).status).toBe(403);
    expect((await viewer.delete(`/personas/${id}/pin`)).status).toBe(403);
  });

  it('12ab, 123, 123456789 — 400 с fieldErrors.pin, введённое значение не возвращается', async () => {
    const id = await createPersona('Валидаторов');
    const manager = await e2e.operator(['personas.update']);

    for (const pin of ['12ab', '123', '123456789']) {
      const res = await manager.put<ErrorResponse>(`/personas/${id}/pin`, { pin });
      expect(res.status).toBe(400);
      expect(res.body.fieldErrors?.pin).toBeDefined();
      expect(JSON.stringify(res.body)).not.toContain(pin);
    }
  });

  it('установка → hasPin в деталях и списке → сброс; лишних полей в ответах нет', async () => {
    const id = await createPersona('Пинов');
    const manager = await e2e.operator(['personas.update', 'personas.view']);

    const set = await manager.put(`/personas/${id}/pin`, { pin: '739148' });
    expect(set.status).toBe(204);
    expect(set.body).toBeUndefined();

    const detail = await manager.get<PersonaDetail>(`/personas/${id}`);
    const list = await manager.get<PersonaListPage>('/personas', { q: 'Пинов' });
    expect(detail.body.hasPin).toBe(true);
    expect(list.body.items.find((item) => item.id === id)?.hasPin).toBe(true);

    for (const body of [detail.body, list.body]) {
      const keys = collectKeys(body);
      expect(FORBIDDEN_KEYS.filter((key) => keys.has(key))).toEqual([]);
      expect(JSON.stringify(body)).not.toContain('739148');
    }

    expect((await manager.delete(`/personas/${id}/pin`)).status).toBe(204);
    expect((await manager.get<PersonaDetail>(`/personas/${id}`)).body.hasPin).toBe(false);
  });

  it('занятый пин — 409 persona.pinTaken без params и без владельца', async () => {
    const owner = await createPersona('Владельцев');
    const other = await createPersona('Другов');
    expect((await admin.put(`/personas/${owner}/pin`, { pin: '2580' })).status).toBe(204);

    const res = await admin.put<ErrorResponse>(`/personas/${other}/pin`, { pin: '2580' });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('persona.pinTaken');
    expect(res.body.params).toBeUndefined();
    expect(res.body.fieldErrors?.pin).toBeDefined();
    const raw = JSON.stringify(res.body);
    expect(raw).not.toContain(owner);
    expect(raw).not.toContain('Владельцев');
    expect(raw).not.toContain('2580');
  });

  it('перебор: 10 отказов «занят» за 15 минут — пауза оператору (429), другой оператор работает', async () => {
    const probe = await createPersona('Подборов');
    const target = await createPersona('Перебиров');
    const taken = Array.from({ length: PIN_TAKEN_LIMIT }, (_, index) => `${7000 + index}`);
    for (const [index, pin] of taken.entries()) {
      // Фамилия — только буквы: суффикс из алфавита, а не номер.
      const owner = await createPersona(`Занятов${'абвгдежзиклмнопрст'[index]}`);
      expect((await admin.put(`/personas/${owner}/pin`, { pin })).status).toBe(204);
    }

    const prober = await e2e.operator(['personas.view', 'personas.update']);
    for (const pin of taken) {
      expect((await prober.put<ErrorResponse>(`/personas/${probe}/pin`, { pin })).body.code).toBe('persona.pinTaken');
    }

    // Даже свободный пин — пауза: иначе перебор просто чередовал бы.
    const blocked = await prober.put<ErrorResponse>(`/personas/${probe}/pin`, { pin: '6100' });
    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe('persona.pinTakenTooOften');
    expect(blocked.body.params).toEqual({ minutes: 15 });
    expect(JSON.stringify(blocked.body)).not.toContain('6100');

    const colleague = await e2e.operator(['personas.view', 'personas.update']);
    expect((await colleague.put(`/personas/${target}/pin`, { pin: '6100' })).status).toBe(204);
  });

  // Последний в файле: флаг mismatch выставлен до конца жизни приложения.
  it('чужой ключ блокирует установку пинов, но не сервер', async () => {
    const withPin = await createPersona('Старопинов');
    const target = await createPersona('Новопинов');
    expect((await admin.put(`/personas/${withPin}/pin`, { pin: '1111' })).status).toBe(204);

    // Строка «из восстановленного бэкапа», зашифрованная другим ключом.
    const foreign = await createPersona('Чужеключев');
    await e2e.prisma.personaPin.create({
      data: {
        personaId: foreign,
        cipherNonce: new Uint8Array(12),
        cipherText: new Uint8Array(4),
        cipherTag: new Uint8Array(16),
        keyId: 'ffffffffffffffff',
        lookupHmac: 'f'.repeat(64),
      },
    });
    await keyCheck.check();
    expect(keyCheck.mismatch).toBe(true);

    const set = await admin.put<ErrorResponse>(`/personas/${target}/pin`, { pin: '2222' });
    expect(set.status).toBe(503);
    expect(set.body.code).toBe('persona.pinKeyMismatch');

    // Сброс ключа не требует.
    expect((await admin.delete(`/personas/${withPin}/pin`)).status).toBe(204);
    expect((await admin.get<PersonaDetail>(`/personas/${withPin}`)).body.hasPin).toBe(false);

    // Остальное работает как обычно — в том числе удаление сотрудника с чужим пином.
    expect((await admin.get<PersonaListPage>('/personas')).status).toBe(200);
    expect((await admin.post(`/personas/${target}/cards`, { number: '0012345678' })).status).toBe(201);
    expect((await admin.delete(`/personas/${foreign}`)).status).toBe(204);
    expect(await e2e.prisma.personaPin.count({ where: { personaId: foreign } })).toBe(0);
  });
});
