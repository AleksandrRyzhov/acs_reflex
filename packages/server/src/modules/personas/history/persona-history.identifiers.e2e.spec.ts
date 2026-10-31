import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  EVENT_CATALOG,
  type ErrorResponse,
  type PersonaCardInfo,
  type PersonaDetail,
  type PersonaHistoryPage,
  type PersonaPlateInfo,
} from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { buildJpeg } from '../../../testing/test-images';
import { PhotoVerdicts } from '../../devices/faces/photo-verdicts';
import { PHOTO_PREVIEW_GENERATOR, type PhotoPreviewGenerator } from '../photo/photo-preview';

/**
 * Типы, которые сценарий «каждое событие сопровождается записью истории» не
 * покрывает: массовые события (изменение и удаление) — одно на всех (шаг 76).
 */
const NOT_IN_SCENARIO = new Set(['persona.bulkUpdated', 'persona.bulkDeleted']);

const PERSONA_EVENT_TYPES = Object.keys(EVENT_CATALOG).filter(
  (type) => type.startsWith('persona.') && !NOT_IN_SCENARIO.has(type),
);

/** Превью не нужно: история от него не зависит, а картинки здесь не проверяются. */
const noPreview: PhotoPreviewGenerator = { available: false, generate: async () => false };

describe('История для идентификаторов (e2e, шаг 73)', () => {
  let e2e: E2eApp;
  let admin: E2eClient;
  let storageDir: string;
  let departmentId: string;
  let accessGroupId: string;
  let rejectingDevice: { id: string; name: string } | undefined;

  beforeAll(async () => {
    storageDir = await mkdtemp(join(tmpdir(), 'reflex-photos-history-'));
    e2e = await createE2eApp('persona-history-identifiers', {
      config: { photoStorageDir: storageDir },
      override: (builder) => builder.overrideProvider(PHOTO_PREVIEW_GENERATOR).useValue(noPreview),
    });
    admin = e2e.superadmin();

    departmentId = (await admin.post<{ id: string }>('/departments', { name: 'Отдел', parentId: null })).body.id;
    accessGroupId = (
      await admin.post<{ id: string }>('/access-groups', { name: 'Группа', description: null, items: [] })
    ).body.id;
  });

  afterAll(async () => {
    await e2e?.close();
    if (storageDir) await rm(storageDir, { recursive: true, force: true });
  });

  function payload(lastName: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      lastName,
      firstName: 'Иван',
      middleName: null,
      personnelNumber: null,
      departmentId,
      accessGroupId,
      positionId: null,
      phone: null,
      note: null,
      validFrom: null,
      validUntil: null,
      ...overrides,
    };
  }

  async function createPersona(lastName: string): Promise<string> {
    const res = await admin.post<PersonaDetail>('/personas', payload(lastName));
    expect(res.status).toBe(201);
    return res.body.id;
  }

  async function assignCard(personaId: string, number: string): Promise<string> {
    const res = await admin.post<PersonaCardInfo>(`/personas/${personaId}/cards`, { number });
    expect(res.status).toBe(201);
    return res.body.id;
  }

  async function assignPlate(personaId: string, number: string): Promise<string> {
    const res = await admin.post<PersonaPlateInfo>(`/personas/${personaId}/plates`, { number });
    expect(res.status).toBe(201);
    return res.body.id;
  }

  async function setPin(personaId: string, pin: string): Promise<void> {
    expect((await admin.put(`/personas/${personaId}/pin`, { pin })).status).toBe(204);
  }

  async function clearPin(personaId: string): Promise<void> {
    expect((await admin.delete(`/personas/${personaId}/pin`)).status).toBe(204);
  }

  async function uploadPhoto(personaId: string, bytes: Uint8Array): Promise<void> {
    const res = await admin.raw(`/personas/${personaId}/photo`, {
      method: 'PUT',
      headers: { 'content-type': 'image/jpeg' },
      body: bytes,
    });
    expect(res.status).toBe(200);
  }

  async function rejectPhoto(personaId: string, code = 'faceQualityLow'): Promise<void> {
    const { sha256 } = await e2e.prisma.personaPhoto.findUniqueOrThrow({ where: { personaId } });
    rejectingDevice ??= await e2e.prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Терминал истории' } });
    await e2e.get(PhotoVerdicts).reject(rejectingDevice, [{ personaId, sha256, code }]);
  }

  async function deletePersona(personaId: string): Promise<void> {
    expect((await admin.delete(`/personas/${personaId}`)).status).toBe(204);
  }

  /** Число записей по типу — отдельно для журнала и для истории. */
  async function countsByType(personaId: string): Promise<{
    events: Record<string, number>;
    history: Record<string, number>;
  }> {
    const [events, history] = await Promise.all([
      e2e.prisma.event.groupBy({ by: ['type'], where: { personaId }, _count: { _all: true } }),
      e2e.prisma.personaChange.groupBy({ by: ['type'], where: { personaId }, _count: { _all: true } }),
    ]);
    const toRecord = (rows: { type: string | null; _count: { _all: number } }[]) =>
      Object.fromEntries(rows.filter((row) => row.type?.startsWith('persona.')).map((row) => [row.type, row._count._all]));
    return { events: toRecord(events), history: toRecord(history) };
  }

  it('каждое событие сотрудника сопровождается записью истории', async () => {
    const id = await createPersona('Сценариев');

    await assignCard(id, '1000000001');
    const secondCard = await assignCard(id, '1000000002');
    expect((await admin.delete(`/personas/${id}/cards/${secondCard}`)).status).toBe(204);

    await assignPlate(id, 'а001аа77');

    await setPin(id, '481516');
    await setPin(id, '481516'); // тот же — ни события, ни истории
    await setPin(id, '234223');

    const photo = buildJpeg(200, 200, { seed: 73 });
    await uploadPhoto(id, photo);
    await uploadPhoto(id, photo); // то же — ни события, ни истории
    // Отказ терминала (persona.photoRejected) пишет синхронизация, а не HTTP:
    // зовём тот же PhotoVerdicts.reject, что и исполнитель после раунда.
    await rejectPhoto(id);
    await rejectPhoto(id); // тот же файл — ни события, ни истории
    expect((await admin.delete(`/personas/${id}/photo`)).status).toBe(204);
    // Явный отказ (нет лица) удаляет фото — persona.photoDiscarded.
    await uploadPhoto(id, buildJpeg(200, 200, { seed: 74 }));
    await rejectPhoto(id, 'SubpicAnalysisModelingError');
    await clearPin(id);
    await setPin(id, '905731');

    expect((await admin.put(`/personas/${id}`, payload('Сценариев', { phone: '+79990000073' }))).status).toBe(200);

    await deletePersona(id);
    // Восстановление (шаг 78) — тоже событие с записью истории.
    expect((await admin.post(`/personas/${id}/restore`, {})).status).toBe(200);

    const { events, history } = await countsByType(id);
    expect(history).toEqual(events);

    // Повторы не дали записей: пин — установка, смена и повторная установка; фото — две загрузки и удаление.
    expect(history['persona.pinSet']).toBe(3);
    expect(history['persona.photoChanged']).toBe(3);
    expect(history['persona.photoRejected']).toBe(1);
    expect(history['persona.photoDiscarded']).toBe(1);

    // Новый тип события сотрудника, не покрытый сценарием, роняет тест своим именем.
    const uncovered = PERSONA_EVENT_TYPES.filter((type) => !events[type]);
    expect(uncovered).toEqual([]);
  });

  it('пин-код не попадает в историю', async () => {
    const id = await createPersona('Пинов');
    await setPin(id, '739148');
    await setPin(id, '802615');
    await clearPin(id);
    await setPin(id, '739148');
    await deletePersona(id);

    // Все текстовые колонки, а не только identifier_value: пин не должен
    // оказаться нигде, в том числе там, куда «не должен был» попасть.
    const columns = await e2e.prisma.$queryRaw<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'persona_changes' AND data_type = 'text'`;
    expect(columns.length).toBeGreaterThan(1);

    const rows = await e2e.prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT * FROM persona_changes WHERE persona_id = ${id}::uuid`;
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      for (const { column_name } of columns) {
        const value = row[column_name];
        if (typeof value !== 'string') continue;
        expect(value).not.toContain('739148');
        expect(value).not.toContain('802615');
      }
    }

    const pinRows = rows.filter((row) => row.type === 'persona.pinSet' || row.type === 'persona.pinCleared');
    // Установка, смена, сброс, установка и сброс при удалении.
    expect(pinRows).toHaveLength(5);
    for (const row of pinRows) expect(row.identifier_value).toBeNull();
  });

  it('автономер в истории — в том виде, как его ввели', async () => {
    const id = await createPersona('Номеров');
    await assignPlate(id, 'а123вс77');

    const entry = await e2e.prisma.personaChange.findFirst({ where: { personaId: id, type: 'persona.plateAssigned' } });
    expect(entry?.identifierValue).toBe('а123вс77');
  });

  it('удаление: сначала отзывы, потом удаление', async () => {
    const id = await createPersona('Отзывов');
    await assignCard(id, '2000000001');
    await assignCard(id, '2000000002');
    await assignPlate(id, 'в777ор50');
    await setPin(id, '615243');

    await deletePersona(id);

    const res = await admin.get<PersonaHistoryPage>(`/personas/${id}/history`);
    expect(res.status).toBe(200);
    const [deleted, pin, plate, ...rest] = res.body.items;
    expect(deleted!.type).toBe('persona.deleted');
    expect(pin!.type).toBe('persona.pinCleared');
    expect(pin!.identifierValue).toBeNull();
    expect(plate!.type).toBe('persona.plateRevoked');
    expect(plate!.identifierValue).toBe('в777ор50');

    const cards = rest.slice(0, 2);
    expect(cards.map((entry) => entry.type)).toEqual(['persona.cardRevoked', 'persona.cardRevoked']);
    expect(cards.map((entry) => entry.identifierValue).sort()).toEqual(['2000000001', '2000000002']);
    // Под отзывами — уже выдачи, а не повторные отзывы.
    expect(rest[2]!.type).toBe('persona.pinSet');
  });

  it('отказ не оставляет истории', async () => {
    const owner = await createPersona('Держателев');
    const ownerCard = await assignCard(owner, '3000000001');
    const other = await createPersona('Чужаков');
    for (let n = 1; n <= 5; n++) await assignCard(other, `300000010${n}`);

    const before = await e2e.prisma.personaChange.count();

    const taken = await admin.post<ErrorResponse>(`/personas/${other}/cards`, { number: '3000000001' });
    expect(taken.status).toBe(409);
    expect(taken.body.code).toBe('persona.cardTaken');

    const foreign = await admin.delete<ErrorResponse>(`/personas/${other}/cards/${ownerCard}`);
    expect(foreign.status).toBe(404);

    const sixth = await admin.post<ErrorResponse>(`/personas/${other}/cards`, { number: '3000000199' });
    expect(sixth.status).toBe(409);
    expect(sixth.body.code).toBe('persona.cardLimit');

    expect(await e2e.prisma.personaChange.count()).toBe(before);
  });

  it('GET /history отдаёт номер карты и заголовок из каталога', async () => {
    const id = await createPersona('Картов');
    await assignCard(id, '0012345678');

    const res = await admin.get<PersonaHistoryPage>(`/personas/${id}/history`);
    expect(res.status).toBe(200);
    const [entry] = res.body.items;
    expect(entry!.type).toBe('persona.cardAssigned');
    expect(entry!.identifierValue).toBe('0012345678');
    expect(entry!.title).toBe('Присвоение карты');
  });
});
