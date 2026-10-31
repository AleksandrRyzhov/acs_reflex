import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  PHOTO_MAX_BYTES,
  type ErrorResponse,
  type PersonaDetail,
  type PersonaListPage,
  type PersonaPhotoInfo,
  type PhotoRejectionNotice,
} from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { expectRejects } from '../../../testing/expect-rejects';
import { buildJpeg, buildPng } from '../../../testing/test-images';
import { MASS_DISCARD_LIMIT, PhotoVerdicts, type RejectedFace } from '../../devices/faces/photo-verdicts';
import { PHOTO_PREVIEW_GENERATOR, type PhotoPreviewGenerator } from './photo-preview';

/** Байты «превью» от поддельного генератора — чтобы отличить превью от оригинала в ответе. */
const FAKE_THUMB = new TextEncoder().encode('fake-thumbnail');

/** Поддельный генератор: считает вызовы и по флагу «не справляется», как превью из битого файла. */
class FakePreviewGenerator implements PhotoPreviewGenerator {
  readonly available = true;
  calls = 0;
  succeed = true;

  async generate(_input: string, output: string): Promise<boolean> {
    this.calls++;
    if (!this.succeed) return false;
    await writeFile(output, FAKE_THUMB);
    return true;
  }
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** Имена всех файлов каталога фото, по алфавиту — порядок обхода readdir не гарантирован. */
async function listFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort();
}

async function setupPhotoApp(label: string, xAccelPrefix: string | null) {
  const storageDir = await mkdtemp(join(tmpdir(), `reflex-photos-${label}-`));
  const generator = new FakePreviewGenerator();
  const e2e = await createE2eApp(label, {
    config: { photoStorageDir: storageDir, photoXAccelPrefix: xAccelPrefix },
    override: (builder) => builder.overrideProvider(PHOTO_PREVIEW_GENERATOR).useValue(generator),
  });
  const admin = e2e.superadmin();
  const departmentId = (await admin.post<{ id: string }>('/departments', { name: 'Отдел', parentId: null })).body.id;
  const accessGroupId = (
    await admin.post<{ id: string }>('/access-groups', { name: 'Группа', description: null, items: [] })
  ).body.id;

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

  return { e2e, admin, storageDir, generator, createPersona };
}

function upload(client: E2eClient, personaId: string, body: Uint8Array | string, contentType = 'image/jpeg') {
  return client.raw(`/personas/${personaId}/photo`, {
    method: 'PUT',
    headers: { 'content-type': contentType },
    body,
  });
}

async function uploadOk(client: E2eClient, personaId: string, body: Uint8Array, contentType = 'image/jpeg') {
  const res = await upload(client, personaId, body, contentType);
  expect(res.status).toBe(200);
  return (await res.json()) as PersonaPhotoInfo;
}

describe('PersonaPhotosController (e2e)', () => {
  let ctx: Awaited<ReturnType<typeof setupPhotoApp>>;

  beforeAll(async () => {
    ctx = await setupPhotoApp('persona-photos', null);
  });

  afterAll(async () => {
    await ctx?.e2e.close();
    if (ctx) await rm(ctx.storageDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    ctx.generator.succeed = true;
  });

  const eventsFor = (personaId: string) =>
    ctx.e2e.prisma.event.count({ where: { personaId, type: 'persona.photoChanged' } });

  it('загрузка JPEG 200×200 → 200, фото в деталях и превью в списке', async () => {
    const id = await ctx.createPersona('Фотов');
    const jpeg = buildJpeg(200, 200, { seed: 1 });

    const info = await uploadOk(ctx.admin, id, jpeg);
    const sha = sha256(jpeg);
    expect(info).toMatchObject({ width: 200, height: 200 });
    expect(info.url).toBe(`/api/personas/${id}/photo?v=${sha}`);
    expect(info.thumbUrl).toBe(`/api/personas/${id}/photo?variant=thumb&v=${sha}`);

    const detail = await ctx.admin.get<PersonaDetail>(`/personas/${id}`);
    expect(detail.body.photo?.url).toContain(sha);
    expect(detail.body.photo).toMatchObject({ width: 200, height: 200 });

    const list = await ctx.admin.get<PersonaListPage>('/personas', { q: 'Фотов' });
    expect(list.body.items.find((item) => item.id === id)?.photoThumbUrl).toBe(info.thumbUrl);

    const row = await ctx.e2e.prisma.personaPhoto.findUniqueOrThrow({ where: { personaId: id } });
    expect(row).toMatchObject({ sha256: sha, mimeType: 'image/jpeg', sizeBytes: jpeg.length, hasPreview: true });
  });

  it('без фото — photo: null и photoThumbUrl: null', async () => {
    const id = await ctx.createPersona('Безфотов');
    expect((await ctx.admin.get<PersonaDetail>(`/personas/${id}`)).body.photo).toBeNull();
    const list = await ctx.admin.get<PersonaListPage>('/personas', { q: 'Безфотов' });
    expect(list.body.items.find((item) => item.id === id)?.photoThumbUrl).toBeNull();
    expect((await ctx.admin.raw(`/personas/${id}/photo`)).status).toBe(404);
  });

  it('тип определяется по содержимому: текст с Content-Type image/jpeg → 422 photo.invalidImage', async () => {
    const id = await ctx.createPersona('Текстов');
    const res = await upload(ctx.admin, id, 'это не картинка, хоть и называется photo.jpg');
    expect(res.status).toBe(422);
    expect(((await res.json()) as ErrorResponse).code).toBe('photo.invalidImage');
  });

  it('PNG под видом JPEG принимается как PNG — тип из сигнатуры, не из заголовка', async () => {
    const id = await ctx.createPersona('Пнгов');
    const png = buildPng(300, 400, 2);
    await uploadOk(ctx.admin, id, png, 'image/jpeg');

    const row = await ctx.e2e.prisma.personaPhoto.findUniqueOrThrow({ where: { personaId: id } });
    expect(row.mimeType).toBe('image/png');
    const res = await ctx.admin.raw(`/personas/${id}/photo`);
    expect(res.headers.get('content-type')).toBe('image/png');
  });

  it('application/pdf → 415 photo.unsupportedType', async () => {
    const id = await ctx.createPersona('Пдфов');
    const res = await upload(ctx.admin, id, buildJpeg(200, 200), 'application/pdf');
    expect(res.status).toBe(415);
    expect(((await res.json()) as ErrorResponse).code).toBe('photo.unsupportedType');
  });

  it('файл больше 5 МБ → 413 photo.tooLarge', async () => {
    const id = await ctx.createPersona('Большов');
    const big = new Uint8Array(PHOTO_MAX_BYTES + 1);
    big.set(buildJpeg(200, 200));

    const res = await upload(ctx.admin, id, big);
    expect(res.status).toBe(413);
    const body = (await res.json()) as ErrorResponse;
    expect(body.code).toBe('photo.tooLarge');
    expect(body.message).toBe('Файл больше 5 МБ');
  });

  it('файл больше 5 МБ без Content-Length (chunked) → 413 по фактическому потоку', async () => {
    const id = await ctx.createPersona('Потоков');
    const chunk = new Uint8Array(1024 * 1024);
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent++ < 8) controller.enqueue(chunk);
        else controller.close();
      },
    });

    const res = await ctx.admin.raw(`/personas/${id}/photo`, {
      method: 'PUT',
      headers: { 'content-type': 'image/jpeg' },
      body,
      duplex: 'half',
    } as RequestInit);
    expect(res.status).toBe(413);
    expect(((await res.json()) as ErrorResponse).code).toBe('photo.tooLarge');
  });

  it('заголовок 30000×30000 отклоняется до декодирования: 422 photo.tooManyPixels, генератор не вызывался', async () => {
    const id = await ctx.createPersona('Бомбов');
    const callsBefore = ctx.generator.calls;
    const filesBefore = await listFiles(ctx.storageDir);

    const res = await upload(ctx.admin, id, buildJpeg(30000, 30000));
    expect(res.status).toBe(422);
    const body = (await res.json()) as ErrorResponse;
    expect(body.code).toBe('photo.tooManyPixels');
    expect(body.message).toBe('Изображение слишком большое: не больше 25 Мп');

    expect(ctx.generator.calls).toBe(callsBefore);
    expect(await listFiles(ctx.storageDir)).toEqual(filesBefore);
  });

  it('изображение 50×50 → 422 photo.tooSmall', async () => {
    const id = await ctx.createPersona('Мелков');
    const res = await upload(ctx.admin, id, buildPng(50, 50));
    expect(res.status).toBe(422);
    expect(((await res.json()) as ErrorResponse).code).toBe('photo.tooSmall');
  });

  it('несуществующий сотрудник → 404, файл на диск не пишется', async () => {
    const filesBefore = await listFiles(ctx.storageDir);
    const res = await upload(ctx.admin, '00000000-0000-4000-8000-000000000000', buildJpeg(200, 200, { seed: 99 }));
    expect(res.status).toBe(404);
    expect(await listFiles(ctx.storageDir)).toEqual(filesBefore);
  });

  it('одинаковое фото хранится одним файлом', async () => {
    const first = await ctx.createPersona('Близнецов');
    const second = await ctx.createPersona('Двойников');
    const jpeg = buildJpeg(220, 220, { seed: 3 });
    const sha = sha256(jpeg);

    await uploadOk(ctx.admin, first, jpeg);
    await uploadOk(ctx.admin, second, jpeg);

    const files = (await listFiles(ctx.storageDir)).filter((name) => name.startsWith(sha));
    expect(files.sort()).toEqual([`${sha}.jpg`, `${sha}.thumb.jpg`]);
  });

  it('замена удаляет файл, на который больше никто не ссылается', async () => {
    const id = await ctx.createPersona('Заменов');
    const oldJpeg = buildJpeg(200, 200, { seed: 4 });
    const newJpeg = buildJpeg(200, 200, { seed: 5 });

    await uploadOk(ctx.admin, id, oldJpeg);
    await uploadOk(ctx.admin, id, newJpeg);

    const files = await listFiles(ctx.storageDir);
    expect(files.filter((name) => name.startsWith(sha256(oldJpeg)))).toEqual([]);
    expect(files).toContain(`${sha256(newJpeg)}.jpg`);
  });

  it('…но не удаляет файл, если он есть у другого сотрудника', async () => {
    const keeper = await ctx.createPersona('Хранителев');
    const changer = await ctx.createPersona('Менялов');
    const shared = buildJpeg(200, 200, { seed: 6 });

    await uploadOk(ctx.admin, keeper, shared);
    await uploadOk(ctx.admin, changer, shared);
    await uploadOk(ctx.admin, changer, buildJpeg(200, 200, { seed: 7 }));
    expect(await listFiles(ctx.storageDir)).toContain(`${sha256(shared)}.jpg`);

    // Удаление фото — тот же принцип.
    expect((await ctx.admin.delete(`/personas/${keeper}/photo`)).status).toBe(204);
    expect((await listFiles(ctx.storageDir)).filter((name) => name.startsWith(sha256(shared)))).toEqual([]);
  });

  it('генератор вернул false → hasPreview = false, ?variant=thumb отдаёт оригинал', async () => {
    const id = await ctx.createPersona('Безпревьюв');
    ctx.generator.succeed = false;
    const png = buildPng(200, 200, 8);

    await uploadOk(ctx.admin, id, png, 'image/png');
    const row = await ctx.e2e.prisma.personaPhoto.findUniqueOrThrow({ where: { personaId: id } });
    expect(row.hasPreview).toBe(false);

    const res = await ctx.admin.raw(`/personas/${id}/photo?variant=thumb`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(png);
  });

  it('превью есть → ?variant=thumb отдаёт превью как image/jpeg', async () => {
    const id = await ctx.createPersona('Превьюев');
    await uploadOk(ctx.admin, id, buildPng(200, 200, 9), 'image/png');

    const res = await ctx.admin.raw(`/personas/${id}/photo?variant=thumb`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(FAKE_THUMB);
  });

  it('GET без personas.view → 403; PUT и DELETE без personas.update → 403', async () => {
    const id = await ctx.createPersona('Закрытов');
    await uploadOk(ctx.admin, id, buildJpeg(200, 200, { seed: 10 }));

    const stranger = await ctx.e2e.operator([]);
    expect((await stranger.raw(`/personas/${id}/photo`)).status).toBe(403);

    const viewer = await ctx.e2e.operator(['personas.view']);
    expect((await viewer.raw(`/personas/${id}/photo`)).status).toBe(200);
    expect((await upload(viewer, id, buildJpeg(200, 200, { seed: 11 }))).status).toBe(403);
    expect((await viewer.delete(`/personas/${id}/photo`)).status).toBe(403);
    expect((await ctx.e2e.anonymous().raw(`/personas/${id}/photo`)).status).toBe(401);
  });

  describe('приговор терминала', () => {
    /** Отказ так, как его пишет синхронизация (PhotoVerdicts) — без терминала. */
    const reject = (personaId: string, at = new Date()) =>
      ctx.e2e.prisma.personaPhoto.update({
        where: { personaId },
        data: {
          terminalVerdict: 'rejected',
          terminalCheckedAt: at,
          rejectReason: 'noFace',
          rejectCode: 'SubpicAnalysisModelingError',
          rejectedByDeviceName: 'Проходная',
        },
      });
    const checkOf = async (personaId: string) =>
      (await ctx.admin.get<PersonaDetail>(`/personas/${personaId}`)).body.photo?.terminalCheck;

    it('новое фото — «не проверено»; отказ виден в карточке с причиной и терминалом, фото на месте', async () => {
      const id = await ctx.createPersona('Приговоров');
      await uploadOk(ctx.admin, id, buildJpeg(200, 200, { seed: 40 }));
      expect(await checkOf(id)).toEqual({ verdict: 'unchecked' });

      await reject(id);

      expect(await checkOf(id)).toEqual({
        verdict: 'rejected',
        checkedAt: expect.any(String),
        reason: 'noFace',
        code: 'SubpicAnalysisModelingError',
        deviceId: null,
        deviceName: 'Проходная',
      });
      expect((await ctx.admin.raw(`/personas/${id}/photo`)).status).toBe(200);
    });

    it('тот же файл ещё раз — приговор остаётся; другой файл — сброшен в «не проверено»', async () => {
      const id = await ctx.createPersona('Перезагрузов');
      const jpeg = buildJpeg(200, 200, { seed: 41 });
      await uploadOk(ctx.admin, id, jpeg);
      await reject(id);

      await uploadOk(ctx.admin, id, jpeg);
      expect((await checkOf(id))?.verdict).toBe('rejected');

      await uploadOk(ctx.admin, id, buildJpeg(200, 200, { seed: 42 }));
      expect(await checkOf(id)).toEqual({ verdict: 'unchecked' });
      const row = await ctx.e2e.prisma.personaPhoto.findUniqueOrThrow({ where: { personaId: id } });
      expect(row).toMatchObject({ terminalCheckedAt: null, rejectReason: null, rejectCode: null, rejectedByDeviceName: null });
    });

    it('фильтр списка по фото: «не подходит», «нет фото»; приговор — в строке списка', async () => {
      // Разные фамилии с общим началом: одинаковое ФИО — persona.fioExists, а поиск q — по подстроке.
      const unfit = await ctx.createPersona('Фильтрфотов');
      const without = await ctx.createPersona('Фильтрфотин');
      const fresh = await ctx.createPersona('Фильтрфотенко');
      await uploadOk(ctx.admin, unfit, buildJpeg(200, 200, { seed: 43 }));
      await uploadOk(ctx.admin, fresh, buildJpeg(200, 200, { seed: 44 }));
      await reject(unfit);

      const ids = async (photo: string) =>
        (await ctx.admin.get<PersonaListPage>('/personas', { q: 'Фильтрфот', photo })).body.items.map((item) => item.id);
      expect(await ids('rejected')).toEqual([unfit]);
      expect(await ids('none')).toEqual([without]);
      expect((await ids('unchecked,rejected')).sort()).toEqual([unfit, fresh].sort());
      const list = await ctx.admin.get<PersonaListPage>('/personas', { q: 'Фильтрфот' });
      expect(Object.fromEntries(list.body.items.map((item) => [item.id, item.photoVerdict]))).toEqual({
        [unfit]: 'rejected',
        [without]: null,
        [fresh]: 'unchecked',
      });
      expect((await ctx.admin.get('/personas', { photo: 'blurry' })).status).toBe(400);
    });

    it('свежие отказы: за последние 10 минут, только активные сотрудники, под personas.view', async () => {
      const recent = await ctx.createPersona('Свежеотказов');
      const old = await ctx.createPersona('Староотказов');
      const deleted = await ctx.createPersona('Удаленотказов');
      for (const [id, seed] of [[recent, 45], [old, 46], [deleted, 47]] as const) {
        await uploadOk(ctx.admin, id, buildJpeg(200, 200, { seed }));
      }
      await reject(recent);
      await reject(old, new Date(Date.now() - 11 * 60_000));
      await reject(deleted);
      expect((await ctx.admin.delete(`/personas/${deleted}`)).status).toBe(204);

      const viewer = await ctx.e2e.operator(['personas.view']);
      const res = await viewer.get<PhotoRejectionNotice[]>('/personas/photo-rejections');
      expect(res.status).toBe(200);
      const mine = res.body.filter((notice) => [recent, old, deleted].includes(notice.personaId));
      expect(mine).toEqual([
        {
          personaId: recent,
          fio: 'Свежеотказов Иван',
          reason: 'noFace',
          deviceId: null,
          deviceName: 'Проходная',
          checkedAt: expect.any(String),
          photoRemoved: false,
        },
      ]);

      expect((await (await ctx.e2e.operator([])).get('/personas/photo-rejections')).status).toBe(403);
    });

    describe('явный отказ — фото удаляется', () => {
      let device: { id: string; name: string };
      beforeAll(async () => {
        device = await ctx.e2e.prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Строгая проходная' } });
      });
      const verdicts = () => ctx.e2e.get(PhotoVerdicts);
      const refuse = (personaId: string, jpeg: Uint8Array, code: string | null = 'SubpicAnalysisModelingError') =>
        verdicts().reject(device, [{ personaId, sha256: sha256(jpeg), code }]);
      const filesOf = async (jpeg: Uint8Array) =>
        (await listFiles(ctx.storageDir)).filter((name) => name.startsWith(sha256(jpeg)));
      const typesFor = async (personaId: string) =>
        (
          await ctx.e2e.prisma.event.findMany({
            where: { personaId, type: { in: ['persona.photoRejected', 'persona.photoDiscarded'] } },
            select: { type: true },
          })
        ).map((event) => event.type);

      it('нет лица — фото и файлы удалены, причина в карточке, «не подходит» в списке, событие photoDiscarded', async () => {
        const id = await ctx.createPersona('Безлицев');
        const jpeg = buildJpeg(200, 200, { seed: 60 });
        await uploadOk(ctx.admin, id, jpeg);

        expect(await refuse(id, jpeg)).toBe(1);

        const detail = (await ctx.admin.get<PersonaDetail>(`/personas/${id}`)).body;
        expect(detail.photo).toBeNull();
        expect(detail.photoDiscard).toEqual({
          discardedAt: expect.any(String),
          reason: 'noFace',
          code: 'SubpicAnalysisModelingError',
          deviceId: device.id,
          deviceName: 'Строгая проходная',
        });
        expect(await filesOf(jpeg)).toEqual([]);
        expect((await ctx.admin.raw(`/personas/${id}/photo`)).status).toBe(404);

        const list = await ctx.admin.get<PersonaListPage>('/personas', { q: 'Безлицев', photo: 'rejected' });
        expect(list.body.items.map((item) => [item.id, item.photoThumbUrl, item.photoVerdict])).toEqual([
          [id, null, 'rejected'],
        ]);
        expect(await typesFor(id)).toEqual(['persona.photoDiscarded']);
        const history = await ctx.e2e.prisma.personaChange.count({ where: { personaId: id, type: 'persona.photoDiscarded' } });
        expect(history).toBe(1);

        const notices = await ctx.admin.get<PhotoRejectionNotice[]>('/personas/photo-rejections');
        expect(notices.body.find((notice) => notice.personaId === id)).toMatchObject({ reason: 'noFace', photoRemoved: true });
      });

      it('повторный отказ того же файла другим терминалом ничего не пишет', async () => {
        const id = await ctx.createPersona('Дваждыотказов');
        const jpeg = buildJpeg(200, 200, { seed: 61 });
        await uploadOk(ctx.admin, id, jpeg);
        await refuse(id, jpeg);
        expect(await refuse(id, jpeg)).toBe(0);
        expect(await typesFor(id)).toEqual(['persona.photoDiscarded']);
      });

      it('новая загрузка снимает причину удаления', async () => {
        const id = await ctx.createPersona('Исправлен');
        const jpeg = buildJpeg(200, 200, { seed: 62 });
        await uploadOk(ctx.admin, id, jpeg);
        await refuse(id, jpeg);

        await uploadOk(ctx.admin, id, buildJpeg(200, 200, { seed: 63 }));
        const detail = (await ctx.admin.get<PersonaDetail>(`/personas/${id}`)).body;
        expect(detail.photoDiscard).toBeNull();
        expect(detail.photo?.terminalCheck).toEqual({ verdict: 'unchecked' });
        expect(await ctx.e2e.prisma.personaPhotoDiscard.count({ where: { personaId: id } })).toBe(0);
      });

      it('нераспознанный код, «не читается», «слишком большой» — фото только помечено, файл на месте', async () => {
        for (const [seed, code] of [[64, 'somethingNew'], [65, 'pictureDecodingFailed'], [66, 'fileSizeExceedError'], [67, null]] as const) {
          const id = await ctx.createPersona(`Помечен${'абвг'[seed - 64]}`);
          const jpeg = buildJpeg(200, 200, { seed });
          await uploadOk(ctx.admin, id, jpeg);
          expect(await refuse(id, jpeg, code)).toBe(1);

          const detail = (await ctx.admin.get<PersonaDetail>(`/personas/${id}`)).body;
          expect(detail.photo?.terminalCheck.verdict).toBe('rejected');
          expect(detail.photoDiscard).toBeNull();
          expect(await filesOf(jpeg)).toContain(`${sha256(jpeg)}.jpg`);
          expect(await typesFor(id)).toEqual(['persona.photoRejected']);
        }
      });

      it('помеченное фото удаляется, когда другой терминал отказал явно', async () => {
        const id = await ctx.createPersona('Сначалапомечен');
        const jpeg = buildJpeg(200, 200, { seed: 68 });
        await uploadOk(ctx.admin, id, jpeg);
        await refuse(id, jpeg, 'somethingNew');
        expect(await refuse(id, jpeg, 'poorFaceQuality')).toBe(1);

        const detail = (await ctx.admin.get<PersonaDetail>(`/personas/${id}`)).body;
        expect(detail.photo).toBeNull();
        expect(detail.photoDiscard?.reason).toBe('poorQuality');
      });

      it('фото, заменённое после отправки на терминал, не удаляется', async () => {
        const id = await ctx.createPersona('Успелзаменить');
        const sent = buildJpeg(200, 200, { seed: 69 });
        const current = buildJpeg(200, 200, { seed: 70 });
        await uploadOk(ctx.admin, id, sent);
        await uploadOk(ctx.admin, id, current);

        expect(await refuse(id, sent)).toBe(0);
        const detail = (await ctx.admin.get<PersonaDetail>(`/personas/${id}`)).body;
        expect(detail.photo?.url).toContain(sha256(current));
        expect(detail.photoDiscard).toBeNull();
      });

      it('файл, который есть у другого сотрудника, остаётся на диске', async () => {
        const refused = await ctx.createPersona('Отказанов');
        const other = await ctx.createPersona('Соседов');
        const jpeg = buildJpeg(200, 200, { seed: 71 });
        await uploadOk(ctx.admin, refused, jpeg);
        await uploadOk(ctx.admin, other, jpeg);

        await refuse(refused, jpeg);
        expect(await filesOf(jpeg)).toContain(`${sha256(jpeg)}.jpg`);
        expect((await ctx.admin.raw(`/personas/${other}/photo`)).status).toBe(200);
      });

      it('сотрудник в корзине — фото не удаляется: он может вернуться', async () => {
        const id = await ctx.createPersona('Вкорзинов');
        const jpeg = buildJpeg(200, 200, { seed: 72 });
        await uploadOk(ctx.admin, id, jpeg);
        expect((await ctx.admin.delete(`/personas/${id}`)).status).toBe(204);

        await refuse(id, jpeg);
        const row = await ctx.e2e.prisma.personaPhoto.findUniqueOrThrow({ where: { personaId: id } });
        expect(row.terminalVerdict).toBe('rejected');
        expect(await ctx.e2e.prisma.personaPhotoDiscard.count({ where: { personaId: id } })).toBe(0);
      });

      it(`больше ${MASS_DISCARD_LIMIT} явных отказов за раунд — не удаляется ничего, только пометка`, async () => {
        const faces: RejectedFace[] = [];
        for (let i = 0; i <= MASS_DISCARD_LIMIT; i++) {
          const id = await ctx.createPersona(`Массов${String.fromCharCode(0x430 + i)}`);
          const jpeg = buildJpeg(200, 200, { seed: 100 + i });
          await uploadOk(ctx.admin, id, jpeg);
          faces.push({ personaId: id, sha256: sha256(jpeg), code: 'SubpicAnalysisModelingError' });
        }

        expect(await verdicts().reject(device, faces)).toBe(MASS_DISCARD_LIMIT + 1);
        const ids = faces.map((face) => face.personaId);
        expect(await ctx.e2e.prisma.personaPhoto.count({ where: { personaId: { in: ids }, terminalVerdict: 'rejected' } })).toBe(
          ids.length,
        );
        expect(await ctx.e2e.prisma.personaPhotoDiscard.count({ where: { personaId: { in: ids } } })).toBe(0);
      });

      it('CHECK: причина удаления — только явный отказ', async () => {
        const id = await ctx.createPersona('Чекотказов');
        const data = { personaId: id, deviceName: 'X', discardedAt: new Date() };
        await expectRejects(() => ctx.e2e.prisma.personaPhotoDiscard.create({ data: { ...data, reason: 'other' } }));
        await ctx.e2e.prisma.personaPhotoDiscard.create({ data: { ...data, reason: 'poorQuality' } });
      });
    });

    describe('целостность приговора (CHECK)', () => {
      let id: string;
      beforeAll(async () => {
        id = await ctx.createPersona('Проверкин');
        await uploadOk(ctx.admin, id, buildJpeg(200, 200, { seed: 48 }));
      });
      const update = (data: Record<string, unknown>) => ctx.e2e.prisma.personaPhoto.update({ where: { personaId: id }, data });

      it('неизвестный приговор отклоняется', async () => {
        await expectRejects(() => update({ terminalVerdict: 'maybe' }));
      });

      it('отказ без причины или без имени терминала отклоняется', async () => {
        await expectRejects(() => update({ terminalVerdict: 'rejected', terminalCheckedAt: new Date(), rejectedByDeviceName: 'X' }));
        await expectRejects(() => update({ terminalVerdict: 'rejected', terminalCheckedAt: new Date(), rejectReason: 'noFace' }));
      });

      it('причина не из списка отклоняется', async () => {
        await expectRejects(() =>
          update({ terminalVerdict: 'rejected', terminalCheckedAt: new Date(), rejectReason: 'ugly', rejectedByDeviceName: 'X' }),
        );
      });

      it('время приговора — ровно у вынесенного: «не проверено» со временем и «подходит» без времени отклоняются', async () => {
        await expectRejects(() => update({ terminalCheckedAt: new Date() }));
        await expectRejects(() => update({ terminalVerdict: 'accepted' }));
      });

      it('причина и терминал у «подходит» отклоняются', async () => {
        await expectRejects(() => update({ terminalVerdict: 'accepted', terminalCheckedAt: new Date(), rejectReason: 'noFace' }));
        await expectRejects(() => update({ terminalVerdict: 'accepted', terminalCheckedAt: new Date(), rejectCode: 'X' }));
      });
    });
  });

  it('байты ответа совпадают с загруженными; Content-Type, nosniff, Cache-Control, ETag', async () => {
    const id = await ctx.createPersona('Байтов');
    const jpeg = buildJpeg(640, 480, { seed: 12 });
    await uploadOk(ctx.admin, id, jpeg);

    const res = await ctx.admin.raw(`/personas/${id}/photo?v=${sha256(jpeg)}`);
    expect(res.status).toBe(200);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(jpeg);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
    expect(res.headers.get('etag')).toBe(`"${sha256(jpeg)}"`);
    expect(res.headers.get('x-accel-redirect')).toBeNull();
  });

  it('мягко удалённый сотрудник: GET → 404, файл на диске остался', async () => {
    const id = await ctx.createPersona('Уволенов');
    const jpeg = buildJpeg(200, 200, { seed: 13 });
    await uploadOk(ctx.admin, id, jpeg);

    expect((await ctx.admin.delete(`/personas/${id}`)).status).toBe(204);

    const res = await ctx.admin.raw(`/personas/${id}/photo`);
    expect(res.status).toBe(404);
    expect(((await res.json()) as ErrorResponse).code).toBe('common.notFound');
    expect(await listFiles(ctx.storageDir)).toContain(`${sha256(jpeg)}.jpg`);
    expect(await ctx.e2e.prisma.personaPhoto.count({ where: { personaId: id } })).toBe(1);
  });

  it('событие persona.photoChanged пишется при загрузке, замене и удалении фото', async () => {
    const id = await ctx.createPersona('Событиев');
    const jpeg = buildJpeg(200, 200, { seed: 14 });

    await uploadOk(ctx.admin, id, jpeg);
    expect(await eventsFor(id)).toBe(1);

    // Тот же файл повторно — фото не изменилось, события нет.
    await uploadOk(ctx.admin, id, jpeg);
    expect(await eventsFor(id)).toBe(1);

    await uploadOk(ctx.admin, id, buildJpeg(200, 200, { seed: 15 }));
    expect(await eventsFor(id)).toBe(2);

    expect((await ctx.admin.delete(`/personas/${id}/photo`)).status).toBe(204);
    expect(await eventsFor(id)).toBe(3);

    // Удаление отсутствующего фото — без события.
    expect((await ctx.admin.delete(`/personas/${id}/photo`)).status).toBe(204);
    expect(await eventsFor(id)).toBe(3);

    const event = await ctx.e2e.prisma.event.findFirstOrThrow({
      where: { personaId: id, type: 'persona.photoChanged' },
    });
    expect(event.personaNameSnapshot).toBe('Событиев Иван');
  });
});

describe('PersonaPhotosController — режим X-Accel (e2e)', () => {
  let ctx: Awaited<ReturnType<typeof setupPhotoApp>>;

  beforeAll(async () => {
    ctx = await setupPhotoApp('persona-photos-xaccel', '/_photos/');
  });

  afterAll(async () => {
    await ctx?.e2e.close();
    if (ctx) await rm(ctx.storageDir, { recursive: true, force: true });
  });

  it('заголовок X-Accel-Redirect с путём к файлу, пустое тело, заголовки на месте', async () => {
    const id = await ctx.createPersona('Нджинксов');
    const jpeg = buildJpeg(200, 200, { seed: 20 });
    const sha = sha256(jpeg);
    await uploadOk(ctx.admin, id, jpeg);

    const full = await ctx.admin.raw(`/personas/${id}/photo`);
    expect(full.status).toBe(200);
    expect(full.headers.get('x-accel-redirect')).toBe(`/_photos/${sha.slice(0, 2)}/${sha}.jpg`);
    expect(full.headers.get('content-type')).toBe('image/jpeg');
    expect(full.headers.get('x-content-type-options')).toBe('nosniff');
    expect(full.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
    expect((await full.arrayBuffer()).byteLength).toBe(0);

    const thumb = await ctx.admin.raw(`/personas/${id}/photo?variant=thumb`);
    expect(thumb.headers.get('x-accel-redirect')).toBe(`/_photos/${sha.slice(0, 2)}/${sha}.thumb.jpg`);
  });
});
