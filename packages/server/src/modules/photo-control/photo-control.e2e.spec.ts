import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describeAccessEvent, type PhotoControlDevice, type PhotoControlDoorAlarm, type PhotoControlLatest, type PhotoControlPassage } from '@reflex/shared';
import type { Prisma } from '../../../generated/prisma/client';
import { createE2eApp, type E2eApp, type E2eClient } from '../../testing/e2e-app';
import { withEventKind } from '../../testing/terminal-events';
import { PassagePhotoStorage, passagePhotoKeyOfRow } from '../devices/events/passage-photo-storage';
import { EventsPartitionService } from '../events/events-partition.service';
import { photoRelativePath } from '../personas/photo/photo-storage';

const MINUTE = 60_000;

/**
 * Photo control: the devices to open windows of, a device's latest passages
 * with the frame and the database photo, and both photos served under
 * `photoControl.view` alone. Rows go into `events` directly, as in the
 * journal's test — ingestion has its own.
 */
describe('Фотоконтроль — /photo-control (e2e)', () => {
  let e2e: E2eApp;
  let guard: E2eClient;
  let framesDir: string;
  let photosDir: string;
  const base = Date.now() - 5 * MINUTE;
  const ids = {} as { door: string; other: string; worker: string; fired: string; department: string };

  let serial = 0;
  function row(data: Partial<Prisma.EventCreateManyInput> & { at: number }): Prisma.EventCreateManyInput {
    const { at, ...rest } = data;
    serial += 1;
    return withEventKind({
      deviceId: ids.door,
      serialNo: BigInt(serial),
      occurredAt: new Date(at),
      deviceNameSnapshot: 'Проходная',
      major: 5,
      minor: 0x4b,
      receivedAt: new Date(at),
      ...rest,
    });
  }

  async function insert(...rows: Prisma.EventCreateManyInput[]): Promise<void> {
    await e2e.get(EventsPartitionService).ensurePartitionsFor(rows.map((r) => r.occurredAt as Date));
    await e2e.prisma.event.createMany({ data: rows });
  }

  const latest = async (deviceId: string, client = guard): Promise<PhotoControlPassage | null> => {
    const res = await client.get<PhotoControlLatest>(`/photo-control/devices/${deviceId}/latest`);
    expect(res.status).toBe(200);
    return res.body.passage;
  };
  const newDevice = async (name: string) => (await e2e.prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name } })).id;

  beforeAll(async () => {
    framesDir = await mkdtemp(join(tmpdir(), 'reflex-e2e-pc-frames-'));
    photosDir = await mkdtemp(join(tmpdir(), 'reflex-e2e-pc-photos-'));
    e2e = await createE2eApp('photo_control', { config: { passagePhotosDir: framesDir, photoStorageDir: photosDir } });
    guard = await e2e.operator(['photoControl.view']);

    const prisma = e2e.prisma;
    ids.door = (await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Проходная', passagePhotos: true } })).id;
    ids.other = (await prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Архив' } })).id;
    const group = await prisma.accessGroup.create({ data: { name: 'Группа фотоконтроля', slot: 104 } });
    const department = await prisma.department.create({ data: { name: 'Охрана', parentId: null, depth: 0 } });
    const persona = (lastName: string) =>
      prisma.persona.create({
        data: {
          lastName,
          firstName: 'Иван',
          middleName: 'Петрович',
          searchName: `${lastName} иван петрович`.toLowerCase(),
          departmentId: department.id,
          accessGroupId: group.id,
        },
      });
    ids.department = department.id;
    ids.worker = (await persona('Иванов')).id;
    ids.fired = (await persona('Сидоров')).id;
    await prisma.persona.update({ where: { id: ids.fired }, data: { deletedAt: new Date() } });
  });

  afterAll(async () => {
    await e2e?.close();
    await rm(framesDir, { recursive: true, force: true });
    await rm(photosDir, { recursive: true, force: true });
  });

  describe('права', () => {
    it('без photoControl.view — 403 на всё, без сессии — 401; journal.view фотоконтроль не открывает', async () => {
      const journal = await e2e.operator(['journal.view', 'personas.view', 'devices.view']);
      const persona = crypto.randomUUID();
      for (const path of [
        '/photo-control/devices',
        '/photo-control/door-alarms',
        `/photo-control/devices/${ids.door}/latest`,
        `/photo-control/frames/${ids.door}/1/1700000000`,
        `/photo-control/personas/${persona}/photo`,
      ]) {
        expect((await journal.get(path)).status).toBe(403);
        expect((await e2e.anonymous().get(path)).status).toBe(401);
      }
    });
  });

  it('свежие тревоги дверей (шаг 198): устройство, название и время — без людей; старше 10 минут — нет', async () => {
    const alarmDoor = ids.other;
    const now = Date.now();
    await insert(
      row({ deviceId: alarmDoor, major: 0x5, minor: 0x1b, at: now - MINUTE, personaId: ids.worker }),
      // Принята сервером 20 минут назад — не свежая.
      row({ deviceId: alarmDoor, major: 0x5, minor: 0x1c, at: now - 20 * MINUTE }),
      // Обычный проход — не тревога.
      row({ deviceId: alarmDoor, at: now - MINUTE }),
    );

    const res = await guard.get<PhotoControlDoorAlarm[]>('/photo-control/door-alarms');

    expect(res.status).toBe(200);
    const mine = res.body.filter((alarm) => alarm.deviceId === alarmDoor);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toEqual({
      key: expect.any(String),
      deviceId: alarmDoor,
      title: describeAccessEvent(0x5, 0x1b).title,
      occurredAt: new Date(now - MINUTE).toISOString(),
    });
    expect(JSON.stringify(res.body)).not.toContain(ids.worker);
  });

  it('список устройств — по имени, с направлением, кадрами и состоянием связи', async () => {
    const res = await guard.get<PhotoControlDevice[]>('/photo-control/devices');
    expect(res.status).toBe(200);
    expect(res.body.map((device) => device.name)).toEqual(['Архив', 'Проходная']);
    expect(res.body[1]).toMatchObject({ id: ids.door, passagePhotos: true, enabled: true });
    expect(typeof res.body[1]!.state).toBe('string');
  });

  it('последний проход устройства: только проходы и отказы этого устройства', async () => {
    const device = await newDevice('Последний');
    await insert(
      row({ at: base, deviceId: device, minor: 0x4c, deviceUserName: 'Гость' }),
      // Подразделение — на момент прохода, из строки (ADR-0015).
      row({ at: base + 1000, deviceId: device, personaId: ids.worker, departmentId: ids.department }),
      // Не проход (дверь оставлена открытой) и чужое устройство — новее, но не в счёт.
      row({ at: base + 2000, deviceId: device, minor: 0x13 }),
      row({ at: base + 3000, deviceId: ids.other, personaId: ids.fired }),
    );

    expect(await latest(device)).toMatchObject({
      category: 'passage',
      title: 'Доступ по лицу',
      personaId: ids.worker,
      personaName: 'Иванов Иван Петрович',
      personaDeleted: false,
      departmentName: 'Охрана',
      photoUrl: null,
    });
  });

  it('отказ незнакомцу — имя с терминала; сколько назад принят — от приёма сервером', async () => {
    const device = await newDevice('Отказ');
    await insert(row({ at: base, deviceId: device, minor: 0x4c, deviceUserName: 'Гость', receivedAt: new Date(Date.now() - 20_000) }));
    const passage = await latest(device);
    expect(passage).toMatchObject({ category: 'denied', severity: 'warning', personaId: null, personaName: null, deviceUserName: 'Гость' });
    expect(passage!.receivedAgoMs).toBeGreaterThanOrEqual(20_000);
    expect(passage!.receivedAgoMs).toBeLessThan(60_000);
  });

  it('старый проход остаётся последним (окно «до следующего прохода»); устройство без проходов — passage: null', async () => {
    const device = await newDevice('Давно');
    await insert(row({ at: Date.now() - 8 * 24 * 60 * MINUTE, deviceId: device, personaId: ids.worker }));
    expect(await latest(device)).toMatchObject({ category: 'passage', personaId: ids.worker });
    expect(await latest(await newDevice('Пусто'))).toBeNull();
  });

  it('кадр: есть файл — ссылка и JPEG под photoControl.view; нет файла — null', async () => {
    const device = await newDevice('Кадры');
    const passage = row({ at: base + 10_000, deviceId: device });
    await insert(passage);
    expect((await latest(device))!.photoUrl).toBeNull();

    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 7, 0xff, 0xd9]);
    await e2e.get(PassagePhotoStorage).save(
      passagePhotoKeyOfRow({ deviceId: device, serialNo: passage.serialNo as bigint, occurredAt: passage.occurredAt as Date, deviceReportedAt: null }),
      jpeg,
    );
    const withFrame = await latest(device);
    expect(withFrame!.photoUrl).toStartWith('/api/photo-control/frames/');
    const frame = await guard.raw(withFrame!.photoUrl!.replace(/^\/api/, ''));
    expect(frame.status).toBe(200);
    expect(frame.headers.get('cache-control')).toContain('immutable');
    expect(new Uint8Array(await frame.arrayBuffer())).toEqual(jpeg);

    expect((await guard.get(`/photo-control/frames/${device}/999/1700000000`)).status).toBe(404);
  });

  it('фото из базы: у сотрудника с фото — ссылка и файл под photoControl.view; у удалённого — нет', async () => {
    const content = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 42, 0xff, 0xd9]);
    for (const personaId of [ids.worker, ids.fired]) {
      const sha = (personaId === ids.worker ? 'b' : 'c').repeat(64);
      await e2e.prisma.personaPhoto.create({
        data: { personaId, sha256: sha, mimeType: 'image/jpeg', sizeBytes: content.length, width: 10, height: 10, hasPreview: false },
      });
      const path = join(photosDir, photoRelativePath(sha, { mime: 'image/jpeg' }));
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, content);
    }
    const workerDoor = await newDevice('Фото сотрудника');
    const firedDoor = await newDevice('Фото удалённого');
    await insert(row({ at: base, deviceId: workerDoor, personaId: ids.worker }), row({ at: base, deviceId: firedDoor, personaId: ids.fired }));

    const worker = await latest(workerDoor);
    expect(worker!.personaPhotoUrl).toBe(`/api/photo-control/personas/${ids.worker}/photo?v=${'b'.repeat(64)}`);
    expect(await latest(firedDoor)).toMatchObject({ personaName: 'Сидоров Иван Петрович', personaDeleted: true, personaPhotoUrl: null });

    const photo = await guard.raw(worker!.personaPhotoUrl!.replace(/^\/api/, ''));
    expect(photo.status).toBe(200);
    expect(new Uint8Array(await photo.arrayBuffer())).toEqual(content);
    // Нет превью — отдаётся оригинал, как у GET /personas/:id/photo.
    expect((await guard.raw(`/photo-control/personas/${ids.worker}/photo?variant=thumb`)).status).toBe(200);
    expect((await guard.raw(`/photo-control/personas/${ids.fired}/photo`)).status).toBe(404);
  });

  it('неизвестное устройство — 404, кривой id — 400', async () => {
    expect((await guard.get(`/photo-control/devices/${crypto.randomUUID()}/latest`)).status).toBe(404);
    expect((await guard.get('/photo-control/devices/not-a-uuid/latest')).status).toBe(400);
  });
});
