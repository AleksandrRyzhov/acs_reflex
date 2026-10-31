import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { randomBytes } from 'node:crypto';
import type { PrismaClient } from '../../../../generated/prisma/client';
import type { PrismaService } from '../../../database/prisma.service';
import { createIsolatedPrisma, type IsolatedPrisma } from '../../../testing/e2e-database';
import { PersonasRepository } from '../../personas/personas.repository';
import type { TerminalPayloadProfile } from '../payload/payload-profile';
import { FACE_PROFILE_VERSION, PAYLOAD_VERSION } from '../payload/payload-versions';
import { DeviceSyncRepository, type PersonaDivergence, type ReconciliationVersions } from './device-sync.repository';
import { grantDeviceAccess } from '../../../testing/access-grants';

/**
 * Step 108: the SQL reconciliation of the desired state with `device_personas`
 * and `device_templates` on a real database — every kind of divergence and
 * every trap of the plan's «Сверка в SQL», each a named test.
 */
describe('Сверка желаемого состояния', () => {
  let database: IsolatedPrisma;
  let prisma: PrismaClient;
  let db: PrismaService;
  const sync = new DeviceSyncRepository(new PersonasRepository());

  const profile: TerminalPayloadProfile = {
    employeeNoMaxLength: 32,
    nameMaxBytes: 128,
    validMin: '2000-01-01',
    validMax: '2037-12-31',
  };

  let departmentId: string;
  let scheduleId: string;
  let groupSlot = 0;
  let cardNo = 1000;

  beforeAll(async () => {
    database = await createIsolatedPrisma('device-reconciliation');
    prisma = database.prisma;
    db = prisma as unknown as PrismaService;
    departmentId = (await prisma.department.create({ data: { name: 'Производство', parentId: null, depth: 0 } })).id;
    scheduleId = (await createSchedule('Рабочие часы', [{ weekday: 1, startMinute: 480, endMinute: 1080 }])).id;
  });

  afterAll(async () => {
    await database.close();
  });

  beforeEach(async () => {
    await prisma.devicePersona.deleteMany();
    await prisma.deviceTemplate.deleteMany();
    await prisma.persona.deleteMany();
    await prisma.accessGroupZone.deleteMany();
    await prisma.accessGroup.deleteMany();
    await prisma.device.deleteMany();
  });

  async function createSchedule(
    name: string,
    intervals: ReadonlyArray<{ weekday: number; startMinute: number; endMinute: number }>,
  ) {
    return prisma.schedule.create({
      data: { name, intervals: { create: intervals.map((interval, index) => ({ ...interval, slot: index + 1 })) } },
    });
  }

  /** A group on the devices with its template number on each (as the allocator would give). */
  async function createGroup(name: string, devices: ReadonlyArray<{ id: string; templateNo: number }>, schedule = scheduleId) {
    const group = await prisma.accessGroup.create({ data: { name, slot: ++groupSlot } });
    for (const device of devices) {
      await grantDeviceAccess(prisma, { accessGroupId: group.id, deviceId: device.id, scheduleId: schedule });
      await prisma.deviceTemplate.create({
        data: { deviceId: device.id, templateNo: device.templateNo, accessGroupId: group.id },
      });
    }
    return group;
  }

  async function createPersona(accessGroupId: string, data: { middleName?: string | null } = {}) {
    return prisma.persona.create({
      data: {
        lastName: 'Иванов',
        firstName: 'Иван',
        middleName: data.middleName ?? null,
        searchName: 'иванов иван',
        departmentId,
        accessGroupId,
      },
    });
  }

  async function setPin(personaId: string, setAt: Date) {
    const data = {
      cipherNonce: randomBytes(12),
      cipherText: randomBytes(4),
      cipherTag: randomBytes(16),
      keyId: 'test',
      lookupHmac: randomBytes(16).toString('hex'),
      setAt,
    };
    await prisma.personaPin.upsert({
      where: { personaId_slot: { personaId, slot: 1 } },
      create: { personaId, ...data },
      update: data,
    });
  }

  async function setPhoto(personaId: string, sha256: string) {
    const data = { sha256, mimeType: 'image/jpeg', sizeBytes: 1000, width: 100, height: 100, hasPreview: false };
    await prisma.personaPhoto.upsert({ where: { personaId }, create: { personaId, ...data }, update: data });
  }

  async function addCard(personaId: string, slot: number, number = String(++cardNo)) {
    return prisma.personaCard.create({ data: { personaId, slot, number } });
  }

  function reconcile(deviceId: string, options: { ids?: string[]; versions?: ReconciliationVersions; with?: TerminalPayloadProfile } = {}) {
    return sync.reconcilePersonas(db, deviceId, options.with ?? profile, options.ids, options.versions);
  }

  /** What the executor (step 112) does after a successful round: the desired state becomes the applied one. */
  async function applyAll(deviceId: string) {
    for (const divergence of await reconcile(deviceId)) {
      const key = { deviceId_personaId: { deviceId, personaId: divergence.personaId } };
      if (divergence.kind === 'delete') {
        await prisma.devicePersona.delete({ where: key });
        continue;
      }
      const applied = {
        appliedUserHash: divergence.desired.userHash,
        appliedCardsHash: divergence.desired.cardsHash,
        appliedFaceKey: divergence.desired.faceKey,
        appliedTemplateNo: divergence.desired.templateNo,
      };
      await prisma.devicePersona.upsert({
        where: key,
        create: { deviceId, personaId: divergence.personaId, ...applied },
        update: applied,
      });
    }
    expect(await reconcile(deviceId)).toEqual([]);
  }

  function only(divergences: PersonaDivergence[]): PersonaDivergence {
    expect(divergences).toHaveLength(1);
    return divergences[0]!;
  }

  function changed(divergence: PersonaDivergence) {
    expect(divergence.kind).toBe('change');
    if (divergence.kind !== 'change') throw new Error('not a change');
    return { user: divergence.user, cards: divergence.cards, face: divergence.face };
  }

  describe('виды расхождений', () => {
    it('сотрудник группы устройства, которого нет на терминале, — добавление с номером и шаблоном', async () => {
      const device = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная' } });
      const group = await createGroup('Офис', [{ id: device.id, templateNo: 3 }]);
      const persona = await createPersona(group.id);

      const divergence = only(await reconcile(device.id));

      expect(divergence).toMatchObject({
        kind: 'add',
        personaId: persona.id,
        applied: null,
        desired: { terminalNo: persona.terminalNo, templateNo: 3, faceKey: null },
      });
    });

    it('записанный сотрудник без изменений — расхождений нет', async () => {
      const device = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная' } });
      const group = await createGroup('Офис', [{ id: device.id, templateNo: 3 }]);
      const persona = await createPersona(group.id);
      await addCard(persona.id, 1);
      await setPin(persona.id, new Date('2026-09-01T10:00:00Z'));
      await setPhoto(persona.id, 'a'.repeat(64));

      await applyAll(device.id);

      expect(await reconcile(device.id)).toEqual([]);
    });

    it('первая попытка записи не удалась (строка с ошибкой, без применённого) — всё ещё добавление', async () => {
      const device = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная' } });
      const group = await createGroup('Офис', [{ id: device.id, templateNo: 3 }]);
      const persona = await createPersona(group.id);
      await prisma.devicePersona.create({
        data: { deviceId: device.id, personaId: persona.id, errorClass: 'data', errorCode: 'badJsonContent' },
      });

      expect(only(await reconcile(device.id))).toMatchObject({
        kind: 'add',
        applied: { userHash: null, cardsHash: null, faceKey: null, templateNo: null },
      });
    });

    it('мягко удалённый сотрудник — удаление по его номеру в терминале', async () => {
      const device = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная' } });
      const group = await createGroup('Офис', [{ id: device.id, templateNo: 3 }]);
      const persona = await createPersona(group.id);
      await applyAll(device.id);

      await prisma.persona.update({ where: { id: persona.id }, data: { deletedAt: new Date() } });

      expect(only(await reconcile(device.id))).toMatchObject({
        kind: 'delete',
        personaId: persona.id,
        terminalNo: persona.terminalNo,
        applied: { templateNo: 3 },
      });
    });

    it('восстановленный сотрудник снова совпадает с записанным', async () => {
      const device = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная' } });
      const group = await createGroup('Офис', [{ id: device.id, templateNo: 3 }]);
      const persona = await createPersona(group.id);
      await applyAll(device.id);
      await prisma.persona.update({ where: { id: persona.id }, data: { deletedAt: new Date() } });

      await prisma.persona.update({ where: { id: persona.id }, data: { deletedAt: null } });

      expect(await reconcile(device.id)).toEqual([]);
    });

    it('устройство убрано из группы — её сотрудники удаляются с терминала', async () => {
      const device = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная' } });
      const group = await createGroup('Офис', [{ id: device.id, templateNo: 3 }]);
      const persona = await createPersona(group.id);
      await applyAll(device.id);

      await prisma.accessGroupZoneDoor.deleteMany({ where: { accessGroupId: group.id, deviceId: device.id } });

      expect(only(await reconcile(device.id))).toMatchObject({ kind: 'delete', personaId: persona.id });
    });

    it('у группы нет действующего номера шаблона на устройстве — сотрудник не должен быть на терминале', async () => {
      const device = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная' } });
      const group = await createGroup('Офис', [{ id: device.id, templateNo: 3 }]);
      await createPersona(group.id);

      // Retired (the group left and came back after the numbers ran out) or never allocated.
      await prisma.deviceTemplate.update({
        where: { deviceId_templateNo: { deviceId: device.id, templateNo: 3 } },
        data: { state: 'retiring' },
      });
      expect(await reconcile(device.id)).toEqual([]);

      await prisma.deviceTemplate.deleteMany();
      expect(await reconcile(device.id)).toEqual([]);
    });

    it('перевод в другую группу устройства — изменение данных (другой шаблон), карты и лицо не трогаются', async () => {
      const device = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная' } });
      const office = await createGroup('Офис', [{ id: device.id, templateNo: 3 }]);
      const warehouse = await createGroup('Склад', [{ id: device.id, templateNo: 4 }]);
      const persona = await createPersona(office.id);
      await applyAll(device.id);

      await prisma.persona.update({ where: { id: persona.id }, data: { accessGroupId: warehouse.id } });

      const divergence = only(await reconcile(device.id));
      expect(changed(divergence)).toEqual({ user: true, cards: false, face: false });
      expect(divergence).toMatchObject({ desired: { templateNo: 4 }, applied: { templateNo: 3 } });
    });

    it('смена ФИО и срока — изменение данных', async () => {
      const device = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная' } });
      const group = await createGroup('Офис', [{ id: device.id, templateNo: 3 }]);
      const persona = await createPersona(group.id);
      await applyAll(device.id);

      await prisma.persona.update({ where: { id: persona.id }, data: { lastName: 'Петров' } });
      expect(changed(only(await reconcile(device.id)))).toEqual({ user: true, cards: false, face: false });
      await applyAll(device.id);

      await prisma.persona.update({ where: { id: persona.id }, data: { validUntil: new Date('2026-12-31') } });
      expect(changed(only(await reconcile(device.id)))).toEqual({ user: true, cards: false, face: false });
    });

    it('то, что не уходит на терминал (телефон, заметка, подразделение, табельный номер), не переписывает его', async () => {
      const device = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная' } });
      const group = await createGroup('Офис', [{ id: device.id, templateNo: 3 }]);
      const persona = await createPersona(group.id);
      await applyAll(device.id);
      const other = await prisma.department.create({ data: { name: 'Склад', parentId: null, depth: 0 } });

      await prisma.persona.update({
        where: { id: persona.id },
        data: { phone: '+375291234567', note: 'Заметка', departmentId: other.id, personnelNumber: '42' },
      });

      expect(await reconcile(device.id)).toEqual([]);
    });

    it('карты: добавление и удаление — изменение только карт; порядок слотов хэш не меняет', async () => {
      const device = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная' } });
      const group = await createGroup('Офис', [{ id: device.id, templateNo: 3 }]);
      const persona = await createPersona(group.id);
      await addCard(persona.id, 1, '0012345678');
      await applyAll(device.id);

      const second = await addCard(persona.id, 2, '0000000001');
      expect(changed(only(await reconcile(device.id)))).toEqual({ user: false, cards: true, face: false });
      await applyAll(device.id);

      // The same numbers in other slots: the terminal gets the same set.
      await prisma.personaCard.deleteMany({ where: { personaId: persona.id } });
      await addCard(persona.id, 1, second.number);
      await addCard(persona.id, 2, '0012345678');
      expect(await reconcile(device.id)).toEqual([]);

      await prisma.personaCard.deleteMany({ where: { personaId: persona.id } });
      expect(changed(only(await reconcile(device.id)))).toEqual({ user: false, cards: true, face: false });
    });

    it('фото: появление, замена и удаление — изменение только лица', async () => {
      const device = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная' } });
      const group = await createGroup('Офис', [{ id: device.id, templateNo: 3 }]);
      const persona = await createPersona(group.id);
      await applyAll(device.id);

      await setPhoto(persona.id, 'a'.repeat(64));
      const added = only(await reconcile(device.id));
      expect(changed(added)).toEqual({ user: false, cards: false, face: true });
      expect(added).toMatchObject({ desired: { faceKey: `${'a'.repeat(64)}:${FACE_PROFILE_VERSION}` } });
      await applyAll(device.id);

      await setPhoto(persona.id, 'b'.repeat(64));
      expect(changed(only(await reconcile(device.id)))).toEqual({ user: false, cards: false, face: true });
      await applyAll(device.id);

      await prisma.personaPhoto.delete({ where: { personaId: persona.id } });
      const removed = only(await reconcile(device.id));
      expect(changed(removed)).toEqual({ user: false, cards: false, face: true });
      expect(removed).toMatchObject({ desired: { faceKey: null } });
    });
  });

  describe('ловушки сверки', () => {
    it('jsonb_build_array, а не concat_ws: NULL не сдвигает поля (дата «с» и та же дата «по» — разные хэши)', async () => {
      const device = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная' } });
      const group = await createGroup('Офис', [{ id: device.id, templateNo: 3 }]);
      const persona = await createPersona(group.id);
      await prisma.persona.update({ where: { id: persona.id }, data: { validFrom: new Date('2026-10-01') } });
      await applyAll(device.id);

      // concat_ws('|', …, NULL, '2026-10-01', NULL) and concat_ws('|', …, NULL, NULL, '2026-10-01') are the same string.
      await prisma.persona.update({
        where: { id: persona.id },
        data: { validFrom: null, validUntil: new Date('2026-10-01') },
      });

      expect(changed(only(await reconcile(device.id)))).toEqual({ user: true, cards: false, face: false });
    });

    it('пустое отчество и отсутствующее — не одно и то же', async () => {
      const device = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная' } });
      const group = await createGroup('Офис', [{ id: device.id, templateNo: 3 }]);
      const persona = await createPersona(group.id, { middleName: null });
      await applyAll(device.id);

      await prisma.persona.update({ where: { id: persona.id }, data: { middleName: '' } });

      expect(changed(only(await reconcile(device.id)))).toEqual({ user: true, cards: false, face: false });
    });

    it('пин — по моменту установки: установка, смена и снятие переписывают сотрудника', async () => {
      const device = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная' } });
      const group = await createGroup('Офис', [{ id: device.id, templateNo: 3 }]);
      const persona = await createPersona(group.id);
      await applyAll(device.id);

      await setPin(persona.id, new Date('2026-09-01T10:00:00Z'));
      expect(changed(only(await reconcile(device.id)))).toEqual({ user: true, cards: false, face: false });
      await applyAll(device.id);

      await setPin(persona.id, new Date('2026-09-02T10:00:00Z'));
      expect(changed(only(await reconcile(device.id)))).toEqual({ user: true, cards: false, face: false });
      await applyAll(device.id);

      await prisma.personaPin.deleteMany({ where: { personaId: persona.id } });
      expect(changed(only(await reconcile(device.id)))).toEqual({ user: true, cards: false, face: false });
    });

    it('пин: шифротекст и lookup_hmac в хэш не входят — ничего производного от пина', async () => {
      const device = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная' } });
      const group = await createGroup('Офис', [{ id: device.id, templateNo: 3 }]);
      const persona = await createPersona(group.id);
      const setAt = new Date('2026-09-01T10:00:00Z');
      await setPin(persona.id, setAt);
      await applyAll(device.id);

      // Another cipher text and HMAC with the same `set_at` (re-encryption under a new key would look so).
      await setPin(persona.id, setAt);

      expect(await reconcile(device.id)).toEqual([]);
    });

    it('в таблицах синхронизации нет колонок пина', async () => {
      const columns = await prisma.$queryRaw<Array<{ column_name: string }>>`
        SELECT column_name FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name IN ('device_personas', 'device_templates')`;

      expect(columns.map((column) => column.column_name).filter((name) => /pin|password|hmac/i.test(name))).toEqual([]);
    });

    it('FULL JOIN: записанное на другом устройстве не становится удалением на этом', async () => {
      const a = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная' } });
      const b = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Склад' } });
      const office = await createGroup('Офис', [{ id: a.id, templateNo: 3 }]);
      const warehouse = await createGroup('Склад', [{ id: b.id, templateNo: 3 }]);
      await createPersona(office.id);
      await createPersona(warehouse.id);
      await applyAll(a.id);
      await applyAll(b.id);

      expect(await reconcile(a.id)).toEqual([]);
      expect(await reconcile(b.id)).toEqual([]);
    });

    it('один сотрудник на двух устройствах сверяется на каждом отдельно', async () => {
      const a = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная' } });
      const b = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Склад' } });
      const group = await createGroup('Офис', [
        { id: a.id, templateNo: 3 },
        { id: b.id, templateNo: 5 },
      ]);
      const persona = await createPersona(group.id);
      await applyAll(a.id);

      expect(await reconcile(a.id)).toEqual([]);
      expect(only(await reconcile(b.id))).toMatchObject({ kind: 'add', personaId: persona.id, desired: { templateNo: 5 } });
    });

    it('точечная сверка видит только названных: остальные записанные — не удаления', async () => {
      const device = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная' } });
      const group = await createGroup('Офис', [{ id: device.id, templateNo: 3 }]);
      const applied = await createPersona(group.id);
      const target = await createPersona(group.id);
      const untouched = await createPersona(group.id);
      await applyAll(device.id);

      await prisma.persona.update({ where: { id: target.id }, data: { lastName: 'Петров' } });
      await prisma.persona.update({ where: { id: untouched.id }, data: { lastName: 'Сидоров' } });
      const fresh = await createPersona(group.id);

      const divergences = await reconcile(device.id, { ids: [target.id, fresh.id] });

      expect(divergences.map((d) => [d.personaId, d.kind]).sort()).toEqual(
        [
          [target.id, 'change'],
          [fresh.id, 'add'],
        ].sort(),
      );
      expect(divergences.some((d) => d.personaId === applied.id)).toBe(false);
    });

    it('точечная сверка: удалённый из списка — удаление', async () => {
      const device = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная' } });
      const group = await createGroup('Офис', [{ id: device.id, templateNo: 3 }]);
      const persona = await createPersona(group.id);
      await createPersona(group.id);
      await applyAll(device.id);

      await prisma.persona.update({ where: { id: persona.id }, data: { deletedAt: new Date() } });

      expect(await reconcile(device.id, { ids: [persona.id] })).toMatchObject([
        { kind: 'delete', personaId: persona.id, terminalNo: persona.terminalNo },
      ]);
      expect(await reconcile(device.id, { ids: [] })).toEqual([]);
    });

    it('профиль устройства — в хэше данных: другой лимит имени переписывает сотрудника, но не карты и лицо', async () => {
      const device = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная' } });
      const group = await createGroup('Офис', [{ id: device.id, templateNo: 3 }]);
      const persona = await createPersona(group.id);
      await setPhoto(persona.id, 'a'.repeat(64));
      await applyAll(device.id);

      const divergence = only(await reconcile(device.id, { with: { ...profile, nameMaxBytes: 64 } }));

      expect(changed(divergence)).toEqual({ user: true, cards: false, face: false });
    });

    it('PAYLOAD_VERSION — в хэше данных и карт, но не лица', async () => {
      const device = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная' } });
      const group = await createGroup('Офис', [{ id: device.id, templateNo: 3 }]);
      const persona = await createPersona(group.id);
      await setPhoto(persona.id, 'a'.repeat(64));
      await applyAll(device.id);

      const divergence = only(
        await reconcile(device.id, { versions: { payload: PAYLOAD_VERSION + 1, faceProfile: FACE_PROFILE_VERSION } }),
      );

      expect(changed(divergence)).toEqual({ user: true, cards: true, face: false });
    });

    it('FACE_PROFILE_VERSION — только в ключе лица', async () => {
      const device = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная' } });
      const group = await createGroup('Офис', [{ id: device.id, templateNo: 3 }]);
      const persona = await createPersona(group.id);
      await createPersona(group.id);
      await setPhoto(persona.id, 'a'.repeat(64));
      await applyAll(device.id);

      const divergence = only(
        await reconcile(device.id, { versions: { payload: PAYLOAD_VERSION, faceProfile: FACE_PROFILE_VERSION + 1 } }),
      );

      // The person without a photo has no face to re-send.
      expect(divergence.personaId).toBe(persona.id);
      expect(changed(divergence)).toEqual({ user: false, cards: false, face: true });
    });
  });

  describe('шаблоны', () => {
    async function applyTemplates(deviceId: string) {
      for (const divergence of await sync.reconcileTemplates(db, deviceId)) {
        if (divergence.kind !== 'write') continue;
        await prisma.deviceTemplate.update({
          where: { deviceId_templateNo: { deviceId, templateNo: divergence.templateNo } },
          data: { appliedHash: divergence.desiredHash },
        });
      }
    }

    it('новый действующий шаблон — запись с расписанием группы на этом устройстве', async () => {
      const device = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная' } });
      const group = await createGroup('Офис', [{ id: device.id, templateNo: 3 }]);

      expect(await sync.reconcileTemplates(db, device.id)).toMatchObject([
        { kind: 'write', templateNo: 3, accessGroupId: group.id, scheduleId, appliedHash: null },
      ]);
    });

    it('записанный шаблон без изменений — расхождений нет', async () => {
      const device = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная' } });
      await createGroup('Офис', [{ id: device.id, templateNo: 3 }]);
      await applyTemplates(device.id);

      expect(await sync.reconcileTemplates(db, device.id)).toEqual([]);
    });

    it('интервалы пересозданы с тем же содержимым (новые id, новый updated_at) — шаблон не переписывается', async () => {
      const device = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная' } });
      const schedule = await createSchedule('Смены', [
        { weekday: 1, startMinute: 480, endMinute: 720 },
        { weekday: 1, startMinute: 780, endMinute: 1080 },
      ]);
      await createGroup('Офис', [{ id: device.id, templateNo: 3 }], schedule.id);
      await applyTemplates(device.id);

      // As the editor saves: all intervals recreated, here in another slot order.
      await prisma.schedule.update({
        where: { id: schedule.id },
        data: {
          description: 'Изменено',
          intervals: {
            deleteMany: {},
            create: [
              { weekday: 1, startMinute: 780, endMinute: 1080, slot: 1 },
              { weekday: 1, startMinute: 480, endMinute: 720, slot: 2 },
            ],
          },
        },
      });

      expect(await sync.reconcileTemplates(db, device.id)).toEqual([]);
    });

    it('изменились интервалы расписания — шаблон переписывается', async () => {
      const device = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная' } });
      const schedule = await createSchedule('Утро', [{ weekday: 1, startMinute: 480, endMinute: 720 }]);
      await createGroup('Офис', [{ id: device.id, templateNo: 3 }], schedule.id);
      await applyTemplates(device.id);

      await prisma.scheduleInterval.updateMany({ where: { scheduleId: schedule.id }, data: { endMinute: 1440 } });

      expect(await sync.reconcileTemplates(db, device.id)).toMatchObject([{ kind: 'write', templateNo: 3 }]);
    });

    it('у группы на устройстве другое расписание — переписывается; с тем же содержимым — нет', async () => {
      const device = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная' } });
      const group = await createGroup('Офис', [{ id: device.id, templateNo: 3 }]);
      await applyTemplates(device.id);
      const same = await createSchedule('Копия', [{ weekday: 1, startMinute: 480, endMinute: 1080 }]);
      const other = await createSchedule('Выходные', [{ weekday: 6, startMinute: 0, endMinute: 1440 }]);

      await prisma.accessGroupZone.updateMany({ where: { accessGroupId: group.id }, data: { scheduleId: same.id } });
      expect(await sync.reconcileTemplates(db, device.id)).toEqual([]);

      await prisma.accessGroupZone.updateMany({ where: { accessGroupId: group.id }, data: { scheduleId: other.id } });
      expect(await sync.reconcileTemplates(db, device.id)).toMatchObject([{ kind: 'write', scheduleId: other.id }]);
    });

    it('пустое расписание — тоже содержимое: шаблон пишется (доступа нет)', async () => {
      const device = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная' } });
      const empty = await createSchedule('Никогда', []);
      await createGroup('Офис', [{ id: device.id, templateNo: 3 }], empty.id);

      const [divergence] = await sync.reconcileTemplates(db, device.id);

      expect(divergence).toMatchObject({ kind: 'write', scheduleId: empty.id });
    });

    it('PAYLOAD_VERSION — в хэше шаблона', async () => {
      const device = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная' } });
      await createGroup('Офис', [{ id: device.id, templateNo: 3 }]);
      await applyTemplates(device.id);

      const divergences = await sync.reconcileTemplates(db, device.id, {
        payload: PAYLOAD_VERSION + 1,
        faceProfile: FACE_PROFILE_VERSION,
      });

      expect(divergences).toMatchObject([{ kind: 'write', templateNo: 3 }]);
    });

    it('шаблоны другого устройства не попадают в сверку этого', async () => {
      const a = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная' } });
      const b = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Склад' } });
      await createGroup('Офис', [{ id: b.id, templateNo: 3 }]);

      expect(await sync.reconcileTemplates(db, a.id)).toEqual([]);
    });

    it('выводимый шаблон — к выключению: записан ли он и ссылается ли на него кто-то', async () => {
      const device = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная' } });
      const group = await createGroup('Офис', [{ id: device.id, templateNo: 3 }]);
      const persona = await createPersona(group.id);
      await applyTemplates(device.id);
      await applyAll(device.id);
      await prisma.accessGroupZone.deleteMany({ where: { accessGroupId: group.id } });
      await prisma.deviceTemplate.update({
        where: { deviceId_templateNo: { deviceId: device.id, templateNo: 3 } },
        data: { state: 'retiring' },
      });

      expect(await sync.reconcileTemplates(db, device.id)).toEqual([
        { kind: 'retire', templateNo: 3, written: true, referenced: true },
      ]);

      await prisma.devicePersona.delete({ where: { deviceId_personaId: { deviceId: device.id, personaId: persona.id } } });
      expect(await sync.reconcileTemplates(db, device.id)).toEqual([
        { kind: 'retire', templateNo: 3, written: true, referenced: false },
      ]);
    });

    it('действующий шаблон без группы на устройстве не пишется — его выводит аллокатор', async () => {
      const device = await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная' } });
      const group = await createGroup('Офис', [{ id: device.id, templateNo: 3 }]);

      await prisma.accessGroupZone.deleteMany({ where: { accessGroupId: group.id } });

      expect(await sync.reconcileTemplates(db, device.id)).toEqual([]);
    });
  });
});
