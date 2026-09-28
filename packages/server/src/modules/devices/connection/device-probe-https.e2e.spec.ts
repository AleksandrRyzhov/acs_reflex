import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import type { DeviceItem, DeviceProbeResult, DeviceStatus, ErrorResponse, SaveDeviceConnectionDto } from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { startFakeIsapiDevice, type FakeIsapiDevice } from '../../../testing/fake-isapi-device';
import { createSelfSignedCertificate } from '../../../testing/self-signed-certificate';
import { certificateFingerprint } from '../isapi/peer-certificate';
import { DeviceSupervisor } from '../runtime/device-supervisor';
import { DeviceConnections } from './device-connections';

/**
 * Probe over HTTPS (step 92): the certificate is shown, confirmed by the
 * operator and pinned; the password goes only to a confirmed certificate.
 * Also the background connection over HTTPS (step 94): pinned certificate,
 * replaced certificate.
 */
describe('Проверка связи по HTTPS и закрепление сертификата (e2e)', () => {
  const certificate = createSelfSignedCertificate();
  const fingerprint = certificateFingerprint(certificate.cert);
  const foreign = createSelfSignedCertificate().cert;

  let e2e: E2eApp;
  let fake: FakeIsapiDevice;
  let manager: E2eClient;

  beforeAll(async () => {
    fake = startFakeIsapiDevice({ tls: certificate });
    e2e = await createE2eApp('device-probe-https');
    manager = await e2e.operator(['devices.manage', 'devices.view']);
  });

  afterAll(async () => {
    await e2e?.close();
    await fake?.stop();
  });

  beforeEach(async () => {
    fake.clearJournal();
    await e2e.prisma.device.updateMany({ data: { serialNumber: null } });
  });

  function connection(overrides: Partial<SaveDeviceConnectionDto> = {}): SaveDeviceConnectionDto {
    return {
      host: '127.0.0.1',
      port: fake.port,
      scheme: 'https',
      login: fake.credentials.login,
      password: fake.credentials.password,
      direction: null,
      ...overrides,
    };
  }

  let counter = 0;
  async function connectedDevice(): Promise<DeviceItem> {
    counter += 1;
    const created = await manager.post<DeviceItem>('/devices', { name: `Проходная HTTPS ${counter}-${Date.now()}` });
    const res = await manager.put<DeviceItem>(`/devices/${created.body.id}/connection`, connection());
    expect(res.status).toBe(200);
    return res.body;
  }

  const probe = <T>(id: string, body: object = {}) => manager.post<T>(`/devices/${id}/probe`, body);

  it('первая проверка: отпечаток на подтверждение, пароль терминалу не отправлялся, ничего не закреплено', async () => {
    const device = await connectedDevice();

    const res = await probe<DeviceProbeResult>(device.id);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ outcome: 'certificateUntrusted', fingerprint, pinnedFingerprint: null });
    // Только TLS-рукопожатие: ни одного HTTP-запроса, ни одного digest-ответа.
    expect(fake.journal).toHaveLength(0);
    const row = await e2e.prisma.device.findUniqueOrThrow({ where: { id: device.id } });
    expect(row.tlsCertificatePem).toBeNull();
  });

  it('подтверждён не тот отпечаток — device.certificateChanged, к терминалу ни одного запроса', async () => {
    const device = await connectedDevice();

    const res = await probe<ErrorResponse>(device.id, { trustedFingerprint: certificateFingerprint(foreign) });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('device.certificateChanged');
    expect(fake.journal).toHaveLength(0);
  });

  it('подтверждённый отпечаток закрепляется: сертификат в БД, отпечаток в карточке, событие в журнале', async () => {
    const device = await connectedDevice();

    const res = await probe<DeviceProbeResult>(device.id, { trustedFingerprint: fingerprint });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ outcome: 'connected', certificate: { fingerprint, pinnedNow: true } });
    const item = await manager.get<DeviceItem>(`/devices/${device.id}`);
    expect(item.body.certificateFingerprint).toBe(fingerprint);
    expect(item.body.serialNumber).not.toBeNull();
    // PEM наружу не отдаётся — только отпечаток.
    expect(JSON.stringify(item.body)).not.toContain('BEGIN CERTIFICATE');
    const audit = await e2e.prisma.event.findMany({ where: { deviceId: device.id, type: 'device.connectionChanged' } });
    // Сохранение формы и закрепление.
    expect(audit).toHaveLength(2);

    // Дальше проверка идёт по закреплённому сертификату без подтверждения.
    const again = await probe<DeviceProbeResult>(device.id);
    expect(again.body).toMatchObject({ outcome: 'connected', certificate: { fingerprint, pinnedNow: false } });
  });

  it('терминал отдаёт не закреплённый сертификат — снова подтверждение, с прежним отпечатком; пароль не отправлялся', async () => {
    const device = await connectedDevice();
    await e2e.prisma.device.update({ where: { id: device.id }, data: { tlsCertificatePem: foreign } });

    const res = await probe<DeviceProbeResult>(device.id);

    expect(res.body).toEqual({
      outcome: 'certificateUntrusted',
      fingerprint,
      pinnedFingerprint: certificateFingerprint(foreign),
    });
    expect(fake.journal).toHaveLength(0);
  });

  it('у принятого устройства сменился сертификат — device.certificateMismatch, подтвердить здесь нельзя', async () => {
    const device = await connectedDevice();
    await e2e.prisma.device.update({
      where: { id: device.id },
      data: { tlsCertificatePem: foreign, adoptionState: 'adopted' },
    });

    const plain = await probe<ErrorResponse>(device.id);
    const trusted = await probe<ErrorResponse>(device.id, { trustedFingerprint: fingerprint });

    expect(plain.body.code).toBe('device.certificateMismatch');
    expect(trusted.body.code).toBe('device.certificateMismatch');
    expect(fake.journal).toHaveLength(0);
    const row = await e2e.prisma.device.findUniqueOrThrow({ where: { id: device.id } });
    expect(row.tlsCertificatePem).toBe(foreign);
  });

  it('новый адрес того же терминала сохраняет закрепление, переход на HTTP — снимает', async () => {
    const device = await connectedDevice();
    await probe(device.id, { trustedFingerprint: fingerprint });

    // Закрепление привязано к терминалу, а не к адресу (DeviceConnectionService.updateConnection).
    const moved = await manager.put<DeviceItem>(
      `/devices/${device.id}/connection`,
      connection({ host: '192.168.1.64', port: 8443 }),
    );
    expect(moved.body.certificateFingerprint).toBe(fingerprint);

    const http = await manager.put<DeviceItem>(`/devices/${device.id}/connection`, connection({ scheme: 'http' }));
    expect(http.body.certificateFingerprint).toBeNull();
  });

  // Связь в фоне (шаг 94) — здесь, потому что нужен терминал с HTTPS.
  describe('фоновая связь', () => {
    beforeEach(async () => {
      // Devices of the tests above leave the runtime: each test works with its own.
      await e2e.prisma.device.updateMany({ data: { enabled: false } });
    });

    async function tick(): Promise<void> {
      await e2e.get(DeviceSupervisor).runOnce();
      await e2e.get(DeviceConnections).whenIdle();
    }

    const status = async (id: string) => (await manager.get<DeviceStatus>(`/devices/${id}/status`)).body;

    it('подтверждённый сертификат: фон ходит по закреплённому и выходит на связь', async () => {
      const device = await connectedDevice();
      await probe(device.id, { trustedFingerprint: fingerprint });

      await tick();

      expect((await status(device.id)).state).toBe('online');
    });

    it('у принятого устройства сменился сертификат — карантин в БД и журнале, пароль не уходит', async () => {
      const device = await connectedDevice();
      await e2e.prisma.device.update({
        where: { id: device.id },
        data: { tlsCertificatePem: foreign, adoptionState: 'adopted' },
      });
      fake.clearJournal();

      await tick();

      const state = await status(device.id);
      expect(state.state).toBe('identityMismatch');
      expect(state.error?.code).toBe('device.identityMismatch');
      // TLS handshakes only: not one HTTP request reached the terminal.
      expect(fake.journal).toHaveLength(0);
      const row = await e2e.prisma.device.findUniqueOrThrow({ where: { id: device.id } });
      expect(row.adoptionState).toBe('replaced');
      const audit = await e2e.prisma.event.findMany({ where: { deviceId: device.id, type: 'device.certificateMismatch' } });
      expect(audit).toHaveLength(1);

      await tick();
      expect(await e2e.prisma.event.count({ where: { deviceId: device.id, type: 'device.certificateMismatch' } })).toBe(1);
    });

    it('у непринятого — identityMismatch без карантина: оператор подтверждает новый сертификат проверкой связи', async () => {
      const device = await connectedDevice();
      await e2e.prisma.device.update({ where: { id: device.id }, data: { tlsCertificatePem: foreign } });
      fake.clearJournal();

      await tick();

      const state = await status(device.id);
      expect(state.state).toBe('identityMismatch');
      expect(state.error?.code).toBe('device.certificateMismatch');
      expect(fake.journal).toHaveLength(0);
      const row = await e2e.prisma.device.findUniqueOrThrow({ where: { id: device.id } });
      expect(row.adoptionState).toBe('new');
      expect(await e2e.prisma.event.count({ where: { deviceId: device.id, type: 'device.certificateMismatch' } })).toBe(0);
    });
  });

  it('неверный формат отпечатка — 400 до всякой сети', async () => {
    const device = await connectedDevice();

    const res = await probe<ErrorResponse>(device.id, { trustedFingerprint: 'not-a-fingerprint' });

    expect(res.status).toBe(400);
    expect(fake.journal).toHaveLength(0);
  });
});
