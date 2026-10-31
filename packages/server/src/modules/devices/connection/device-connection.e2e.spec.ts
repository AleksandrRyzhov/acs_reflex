import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { createServer } from 'node:net';
import type { DeviceItem, DeviceProbeResult, ErrorResponse, SaveDeviceConnectionDto } from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { addCatalogModel, SECOND_TEST_MODEL } from '../../../testing/catalog-model';
import { startFakeIsapiDevice, type FakeIsapiDevice } from '../../../testing/fake-isapi-device';

/**
 * Connection form and probe over HTTP (step 92). One fake device per file
 * (plan, «Тестирование»); HTTPS and the certificate — device-probe-https.e2e.spec.ts.
 */
describe('Подключение устройства и проверка связи (e2e, HTTP)', () => {
  let e2e: E2eApp;
  let fake: FakeIsapiDevice;
  let manager: E2eClient;

  beforeAll(async () => {
    fake = startFakeIsapiDevice();
    e2e = await createE2eApp('device-connection');
    manager = await e2e.operator(['devices.manage']);
  });

  afterAll(async () => {
    await e2e?.close();
    await fake?.stop();
  });

  beforeEach(async () => {
    fake.clearJournal();
    fake.clearFaults();
    fake.unlock();
    // The fake is one terminal: each test connects it afresh, as if to a new device.
    await e2e.prisma.device.updateMany({ data: { serialNumber: null } });
  });

  function connection(overrides: Partial<SaveDeviceConnectionDto> = {}): SaveDeviceConnectionDto {
    return {
      host: '127.0.0.1',
      port: fake.port,
      scheme: 'http',
      login: fake.credentials.login,
      password: fake.credentials.password,
      ...overrides,
    };
  }

  let counter = 0;
  async function createDevice(): Promise<DeviceItem> {
    counter += 1;
    const res = await manager.post<DeviceItem>('/devices', { name: `Проходная ${counter}-${Date.now()}` });
    expect(res.status).toBe(201);
    return res.body;
  }

  async function connectedDevice(): Promise<DeviceItem> {
    const device = await createDevice();
    const res = await manager.put<DeviceItem>(`/devices/${device.id}/connection`, connection());
    expect(res.status).toBe(200);
    return res.body;
  }

  function events(deviceId: string, type: string) {
    return e2e.prisma.event.findMany({ where: { deviceId, type } });
  }

  it('без devices.manage форма подключения и проверка связи — 403, даже с devices.view', async () => {
    const device = await createDevice();
    const viewer = await e2e.operator(['devices.view']);

    const put = await viewer.put<ErrorResponse>(`/devices/${device.id}/connection`, connection());
    const probe = await viewer.post<ErrorResponse>(`/devices/${device.id}/probe`, {});

    expect(put.status).toBe(403);
    expect(probe.status).toBe(403);
    expect(fake.journal).toHaveLength(0);
  });

  it('новое устройство не настроено: проверка связи — device.notConfigured, к устройству ни одного запроса', async () => {
    const device = await createDevice();

    const res = await manager.post<ErrorResponse>(`/devices/${device.id}/probe`, {});

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('device.notConfigured');
    expect(res.body.params?.deviceId).toBe(device.id);
    expect(fake.journal).toHaveLength(0);
  });

  it('адрес вне разрешённых сетей и имя узла отклоняются с подсветкой поля host', async () => {
    const device = await createDevice();

    const publicIp = await manager.put<ErrorResponse>(`/devices/${device.id}/connection`, connection({ host: '8.8.8.8' }));
    const hostname = await manager.put<ErrorResponse>(
      `/devices/${device.id}/connection`,
      connection({ host: 'terminal.local' }),
    );

    expect(publicIp.body.code).toBe('device.addressNotAllowed');
    expect(publicIp.body.fieldErrors?.host).toBeDefined();
    expect(hostname.body.code).toBe('device.addressNotIp');
  });

  it('пароль обязателен, пока он не задан: пустое поле — device.passwordRequired у поля password', async () => {
    const device = await createDevice();

    const res = await manager.put<ErrorResponse>(`/devices/${device.id}/connection`, connection({ password: '' }));

    expect(res.status).toBe(422);
    expect(res.body.code).toBe('device.passwordRequired');
    expect(res.body.fieldErrors?.password).toBeDefined();
  });

  it('сохранение подключения: «настроено», пароль только признаком и шифром в БД, аудит без секретов', async () => {
    const device = await createDevice();

    const res = await manager.put<DeviceItem>(`/devices/${device.id}/connection`, connection());

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      configured: true,
      host: '127.0.0.1',
      port: fake.port,
      scheme: 'http',
      login: fake.credentials.login,
      hasPassword: true,
      certificateFingerprint: null,
    });
    // Пароль не уходит наружу ни в каком виде.
    expect(JSON.stringify(res.body)).not.toContain(fake.credentials.password);

    const row = await e2e.prisma.device.findUniqueOrThrow({ where: { id: device.id } });
    expect(row.passwordCipher).not.toBeNull();
    expect(Buffer.from(row.passwordCipher!).toString('utf8')).not.toContain(fake.credentials.password);

    const audit = await events(device.id, 'device.connectionChanged');
    expect(audit).toHaveLength(1);
    // Номер строки журнала — BIGINT (ADR-0023, п. 3): JSON.stringify без замены на нём падает.
    expect(JSON.stringify(audit, (_key, value) => (typeof value === 'bigint' ? value.toString() : value))).not.toContain(fake.credentials.password);
    // Сохранение формы к устройству не ходит.
    expect(fake.journal).toHaveLength(0);
  });

  it('пустой пароль при изменении — прежний пароль остаётся; то же самое ещё раз — без записи и без события', async () => {
    const device = await connectedDevice();
    const before = await e2e.prisma.device.findUniqueOrThrow({ where: { id: device.id } });

    const changed = await manager.put<DeviceItem>(
      `/devices/${device.id}/connection`,
      connection({ password: '', login: 'operator' }),
    );
    const repeated = await manager.put<DeviceItem>(
      `/devices/${device.id}/connection`,
      connection({ password: '', login: 'operator' }),
    );

    expect(changed.status).toBe(200);
    expect(changed.body.login).toBe('operator');
    expect(repeated.status).toBe(200);
    const after = await e2e.prisma.device.findUniqueOrThrow({ where: { id: device.id } });
    expect(Buffer.from(after.passwordCipher!).equals(Buffer.from(before.passwordCipher!))).toBe(true);
    // Первое сохранение (connectedDevice) и изменение логина; повтор ничего не записал.
    expect(await events(device.id, 'device.connectionChanged')).toHaveLength(2);
  });

  it('проверка связи: идентичность и сводка возможностей с терминала, идентичность сохраняется без события', async () => {
    const device = await connectedDevice();

    const res = await manager.post<DeviceProbeResult>(`/devices/${device.id}/probe`, {});

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      outcome: 'connected',
      identity: {
        model: 'F-KD-3323PMC',
        serialNumber: 'F-KD-3323PMC20260629V044840ENGF0910643',
        macAddress: '88:DE:39:00:00:00',
        firmwareVersion: 'V4.48.40',
      },
      capabilities: {
        maxPersons: 1500,
        maxCards: 3000,
        maxFaces: 1500,
        cards: true,
        faces: true,
        events: true,
        captureFace: true,
        captureCard: true,
        doorControl: true,
      },
      certificate: null,
    });
    // Только чтение: ни одного запроса на запись.
    expect(fake.journal.every((request) => request.method === 'GET')).toBe(true);

    const item = await manager.get<DeviceItem>(`/devices/${device.id}`);
    expect(item.body.serialNumber).toBe('F-KD-3323PMC20260629V044840ENGF0910643');
    expect(item.body.model).toBe('F-KD-3323PMC');
    expect(await events(device.id, 'device.updated')).toHaveLength(0);

    // Терминал уже у этого устройства: повторная проверка того же терминала — не «занят».
    const again = await manager.post<DeviceProbeResult>(`/devices/${device.id}/probe`, {});
    expect(again.status).toBe(200);
  });

  it('один терминал нельзя подключить дважды: device.serialNumberTaken со ссылкой на первое устройство', async () => {
    const holder = await connectedDevice();
    expect((await manager.post(`/devices/${holder.id}/probe`, {})).status).toBe(200);
    const second = await connectedDevice();

    const res = await manager.post<ErrorResponse>(`/devices/${second.id}/probe`, {});

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('device.serialNumberTaken');
    expect(res.body.params).toMatchObject({ deviceId: holder.id, name: holder.name });
    const row = await e2e.prisma.device.findUniqueOrThrow({ where: { id: second.id } });
    expect(row.serialNumber).toBeNull();
  });

  it('неверный пароль — device.authFailed, и ровно одна попытка на терминале (блокировка IP)', async () => {
    const device = await createDevice();
    await manager.put(`/devices/${device.id}/connection`, connection({ password: 'wrong-password' }));

    const res = await manager.post<ErrorResponse>(`/devices/${device.id}/probe`, {});

    expect(res.status).toBe(422);
    expect(res.body.code).toBe('device.authFailed');
    expect(fake.failures).toBe(1);
    expect(JSON.stringify(res.body)).not.toContain('wrong-password');
  });

  it('принятое устройство, за адресом которого другой терминал, — device.identityMismatch, идентичность не перезаписана', async () => {
    const device = await connectedDevice();
    await e2e.prisma.device.update({
      where: { id: device.id },
      data: { adoptionState: 'adopted', serialNumber: 'ANOTHER-TERMINAL-0001' },
    });

    const res = await manager.post<ErrorResponse>(`/devices/${device.id}/probe`, {});

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('device.identityMismatch');
    const row = await e2e.prisma.device.findUniqueOrThrow({ where: { id: device.id } });
    expect(row.serialNumber).toBe('ANOTHER-TERMINAL-0001');
  });

  it('выключенное устройство не проверяется — device.disabled, к устройству ни одного запроса', async () => {
    const device = await connectedDevice();
    await e2e.prisma.device.update({ where: { id: device.id }, data: { enabled: false } });

    const res = await manager.post<ErrorResponse>(`/devices/${device.id}/probe`, {});

    expect(res.body.code).toBe('device.disabled');
    expect(fake.journal).toHaveLength(0);
  });

  it('никто не отвечает по адресу — device.unreachable с адресом в сообщении', async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
    const port = (closed.address() as { port: number }).port;
    await new Promise((resolve) => closed.close(resolve));
    const device = await createDevice();
    await manager.put(`/devices/${device.id}/connection`, connection({ port }));

    const res = await manager.post<ErrorResponse>(`/devices/${device.id}/probe`, {});

    expect(res.status).toBe(502);
    expect(res.body.code).toBe('device.unreachable');
    expect(res.body.message).toContain(`127.0.0.1:${port}`);
  });

  describe('сверка модели со справочником (шаг 230, ADR-0046, п. 7)', () => {
    it('проверка связи с неподдерживаемой моделью не сохраняет идентичность', async () => {
      const device = await connectedDevice();
      fake.setIdentity({ model: 'DS-K1T671M' });
      try {
        const res = await manager.post<ErrorResponse>(`/devices/${device.id}/probe`, {});

        expect(res.status).toBe(422);
        expect(res.body.code).toBe('device.modelNotSupported');
        expect(res.body.params).toMatchObject({ deviceId: device.id, model: 'DS-K1T671M' });
        const row = await e2e.prisma.device.findUniqueOrThrow({ where: { id: device.id } });
        expect(row.serialNumber).toBeNull();
        expect(row.model).toBeNull();
        // The password stays, as at the other refusals of a probe.
        expect(row.passwordCipher).not.toBeNull();
      } finally {
        fake.setIdentity({ model: 'F-KD-3323PMC' });
      }
    });

    it('проверка связи с другой моделью справочника — device.modelMismatch, идентичность не сохраняется', async () => {
      const removeSecond = addCatalogModel();
      const device = await connectedDevice();
      fake.setIdentity({ model: SECOND_TEST_MODEL.name });
      try {
        const res = await manager.post<ErrorResponse>(`/devices/${device.id}/probe`, {});

        expect(res.status).toBe(409);
        expect(res.body.code).toBe('device.modelMismatch');
        expect(res.body.params).toMatchObject({ deviceId: device.id, expected: 'iFlow F-KD-3323PMC', actual: 'iFlow TEST-2' });
        const row = await e2e.prisma.device.findUniqueOrThrow({ where: { id: device.id } });
        expect(row.serialNumber).toBeNull();
      } finally {
        fake.setIdentity({ model: 'F-KD-3323PMC' });
        removeSecond();
      }
    });

    it('модель, неизвестная этой версии системы, — device.modelUnknown, к устройству ни одного запроса', async () => {
      const device = await connectedDevice();
      await e2e.prisma.device.update({ where: { id: device.id }, data: { catalogModel: 'vendor.newer-model' } });

      const res = await manager.post<ErrorResponse>(`/devices/${device.id}/probe`, {});

      expect(res.body.code).toBe('device.modelUnknown');
      expect(fake.journal).toHaveLength(0);
    });
  });
});
