import { Logger } from '@nestjs/common';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { formatErrorMessage, UI_MESSAGES, type DeviceDiagnostics, type DeviceItem } from '@reflex/shared';
import { AppConfigService } from '../../config/app-config.service';
import { createE2eApp, type E2eApp, type E2eClient } from '../../testing/e2e-app';
import { startFakeIsapiDevice, type FakeIsapiDevice, type FakeIsapiRequestRecord } from '../../testing/fake-isapi-device';
import { DEVICE_CONNECTION_SETTINGS, type DeviceConnectionSettings } from '../devices/connection/device-connection.constants';
import { DeviceConnections } from '../devices/connection/device-connections';
import { DEFAULT_PHONEBOOK_SYNC_SETTINGS, IntercomPhonebookSync, PHONEBOOK_SYNC_SETTINGS } from '../devices/intercom/intercom-phonebook-sync';
import { DeviceSupervisor } from '../devices/runtime/device-supervisor';
import { DeviceTerminalSettings } from '../devices/settings/device-terminal-settings';
import { SipAccountsRepository } from './sip/sip-accounts.repository';
import { SipStation } from './sip/sip-station';

const MINUTE = 60_000;

async function until(condition: () => boolean | Promise<boolean>, timeoutMs = 8_000): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (!(await condition())) {
    if (performance.now() > deadline) throw new Error('condition not met in time');
    await Bun.sleep(20);
  }
}

function phonebookTraffic(fake: FakeIsapiDevice): FakeIsapiRequestRecord[] {
  return fake.journal.filter((entry) => entry.path.includes('PhoneNumberRecords'));
}

/**
 * Залив SIP и справочника на принятый терминал (шаг 214). Живой терминал не нужен:
 * фейк ISAPI отвечает SIP/1 и PhoneNumberRecords в формате Д13 и регистрируется
 * на станции, только если registrar — loopback.
 */
describe('залив SIP и справочника на терминал (e2e)', () => {
  let e2e: E2eApp;
  let admin: E2eClient;
  let doorA: FakeIsapiDevice;
  let doorB: FakeIsapiDevice;
  let seq = 0;
  let logSpy: ReturnType<typeof spyOn> | null = null;
  let warnSpy: ReturnType<typeof spyOn> | null = null;
  let errorSpy: ReturnType<typeof spyOn> | null = null;
  const logs: string[] = [];

  const connectionSettings: DeviceConnectionSettings = {
    backoffInitialMs: 0,
    backoffMaxMs: 0,
    lostAuditDelayMs: 60 * MINUTE,
    livenessIntervalMs: 60 * MINUTE,
    offlineGraceMs: 0,
  };

  beforeAll(async () => {
    doorA = startFakeIsapiDevice({ identity: { serialNumber: 'DS-SIP-0214A' } });
    doorB = startFakeIsapiDevice({ identity: { serialNumber: 'DS-SIP-0214B' } });
    e2e = await createE2eApp('intercom-provision', {
      override: (builder) =>
        builder
          .overrideProvider(DEVICE_CONNECTION_SETTINGS)
          .useValue(connectionSettings)
          .overrideProvider(PHONEBOOK_SYNC_SETTINGS)
          .useValue({ ...DEFAULT_PHONEBOOK_SYNC_SETTINGS, debounceMs: 0, backoffInitialMs: 0 }),
    });
    admin = e2e.superadmin();
  });

  afterAll(async () => {
    await e2e?.close();
    await doorA?.stop();
    await doorB?.stop();
  });

  beforeEach(async () => {
    await e2e.prisma.intercomNumber.deleteMany();
    await doorA.intercom.reset();
    await doorB.intercom.reset();
    doorA.clearFaults();
    doorB.clearFaults();
    doorA.clearJournal();
    doorB.clearJournal();
    await e2e.prisma.device.updateMany({ data: { enabled: false, serialNumber: null } });
    await settle();
  });

  afterEach(() => {
    logSpy?.mockRestore();
    warnSpy?.mockRestore();
    errorSpy?.mockRestore();
    logSpy = null;
    warnSpy = null;
    errorSpy = null;
    logs.length = 0;
    (e2e.get(AppConfigService) as { intercomSipAdvertisedHost: string | null }).intercomSipAdvertisedHost = null;
  });

  async function settle(): Promise<void> {
    await e2e.get(DeviceSupervisor).runOnce();
    await e2e.get(DeviceConnections).whenIdle();
    await e2e.get(DeviceTerminalSettings).whenIdle();
    await e2e.get(IntercomPhonebookSync).whenIdle();
  }

  async function adopt(name: string, fake: FakeIsapiDevice): Promise<string> {
    seq += 1;
    const created = await admin.post<DeviceItem>('/devices', { name });
    expect(created.status).toBe(201);
    const connected = await admin.put<DeviceItem>(`/devices/${created.body.id}/connection`, {
      host: '127.0.0.1',
      port: fake.port,
      scheme: 'http',
      login: fake.credentials.login,
      password: fake.credentials.password,
    });
    expect(connected.status).toBe(200);
    await settle();
    await until(async () => (await e2e.get(DeviceConnections).status(created.body.id)).state === 'online');
    await e2e.prisma.device.update({ where: { id: created.body.id }, data: { adoptionState: 'adopted' } });
    await settle();
    return created.body.id;
  }

  async function recipient(): Promise<string> {
    seq += 1;
    const res = await admin.post<{ id: string }>('/users', {
      login: `sip${seq}`,
      password: 'Passw0rd!',
      displayName: `Адресат ${seq}`,
      permissions: [],
      isActive: true,
    });
    expect(res.status).toBe(201);
    return res.body.id;
  }

  async function createNumber(input: {
    number: string;
    allTerminals: boolean;
    recipientIds: string[];
    territoryIds?: number[];
  }): Promise<string> {
    const res = await admin.post<{ id: string }>('/intercom/numbers', {
      number: input.number,
      name: 'Номер',
      canOpenDoor: false,
      allTerminals: input.allTerminals,
      recipientIds: input.recipientIds,
      territoryIds: input.territoryIds ?? [],
    });
    expect(res.status).toBe(201);
    return res.body.id;
  }

  function watchLogs(): void {
    const push = (message: unknown) => {
      logs.push(String(message));
    };
    logSpy = spyOn(Logger.prototype, 'log').mockImplementation(push);
    warnSpy = spyOn(Logger.prototype, 'warn').mockImplementation(push);
    errorSpy = spyOn(Logger.prototype, 'error').mockImplementation(push);
  }

  it('принятие → SIP включён с учёткой устройства → терминал зарегистрирован', async () => {
    const id = await adopt('Дверь SIP', doorA);

    const account = await e2e.prisma.intercomSipAccount.findUniqueOrThrow({ where: { deviceId: id } });
    expect(account.username).toMatch(/^rx\d{6}$/);
    expect(doorA.intercom.sipField('enabled')).toBe('true');
    expect(doorA.intercom.sipField('userName')).toBe(account.username);
    expect(doorA.intercom.sipField('authID')).toBe(account.username);
    expect(doorA.intercom.sipField('displayName')).toBe('reflex');
    expect(doorA.intercom.registrar()).toBe('127.0.0.1');
    expect(doorA.intercom.sipField('registrarPort')).toBe(String(e2e.get(SipStation).boundPort));
    expect(doorA.intercom.sipField('expires')).toBe('60');

    const view = await admin.get<DeviceDiagnostics>(`/devices/${id}/diagnostics`);
    expect(view.status).toBe(200);
    expect(view.body.sip!.registeredUntil).not.toBeNull();
    expect(view.body.sip!.line.startsWith('SIP: зарегистрирован до ')).toBe(true);
    expect(doorA.journal.some((entry) => entry.method === 'DELETE' && entry.path.includes('UserInfo'))).toBe(false);
  });

  it('номер «все терминалы» → запись на каждом', async () => {
    await adopt('Дверь А', doorA);
    await adopt('Дверь Б', doorB);
    const userId = await recipient();
    await createNumber({ number: '11', allTerminals: true, recipientIds: [userId] });
    await settle();

    expect(doorA.intercom.recordsOf().map((record) => record.roomNo)).toEqual(['11']);
    expect(doorB.intercom.recordsOf().map((record) => record.roomNo)).toEqual(['11']);
    expect(doorA.intercom.recordsOf()[0]?.phones).toEqual(['11']);
  });

  it('номер зоны → только на терминалах зоны', async () => {
    const zone = await e2e.prisma.territory.create({ data: { name: `Цех ${seq}` } });
    const inZone = await adopt('Дверь зоны', doorA);
    await adopt('Дверь мимо', doorB);
    expect((await admin.put(`/devices/${inZone}/placement`, {
      territoryId: zone.id,
      outerTerritoryId: null,
      terminalDirection: null,
      buttonDirection: null,
    })).status).toBe(200);
    const userId = await recipient();
    await createNumber({ number: '12', allTerminals: false, recipientIds: [userId], territoryIds: [zone.id] });
    await settle();

    expect(doorA.intercom.recordsOf().map((record) => record.roomNo)).toEqual(['12']);
    expect(doorB.intercom.recordsOf()).toEqual([]);
  });

  it('перенос двери в другую зону → номер ушёл с терминала', async () => {
    const zone = await e2e.prisma.territory.create({ data: { name: `Зона А ${seq}` } });
    const next = await e2e.prisma.territory.create({ data: { name: `Зона Б ${seq}` } });
    const id = await adopt('Дверь перенос', doorA);
    expect((await admin.put(`/devices/${id}/placement`, {
      territoryId: zone.id,
      outerTerritoryId: null,
      terminalDirection: null,
      buttonDirection: null,
    })).status).toBe(200);
    const userId = await recipient();
    await createNumber({ number: '13', allTerminals: false, recipientIds: [userId], territoryIds: [zone.id] });
    await settle();
    expect(doorA.intercom.recordsOf().map((record) => record.roomNo)).toEqual(['13']);

    expect((await admin.put(`/devices/${id}/placement`, {
      territoryId: next.id,
      outerTerritoryId: null,
      terminalDirection: null,
      buttonDirection: null,
    })).status).toBe(200);
    await settle();
    expect(doorA.intercom.recordsOf()).toEqual([]);
  });

  it('чужая запись на терминале удалена', async () => {
    doorA.intercom.putForeign('90', '90');
    await adopt('Дверь чужая', doorA);
    expect(doorA.intercom.recordsOf()).toEqual([]);
    expect(doorA.journal.some((entry) => entry.method === 'DELETE' && entry.path.includes('UserInfo'))).toBe(false);
  });

  it('изменение адресатов не трогает терминал', async () => {
    const id = await adopt('Дверь адресаты', doorA);
    const first = await recipient();
    const numberId = await createNumber({ number: '14', allTerminals: true, recipientIds: [first] });
    await settle();
    expect(doorA.intercom.recordsOf().map((record) => record.roomNo)).toEqual(['14']);
    const applied = await e2e.prisma.intercomDevicePhonebook.findUniqueOrThrow({ where: { deviceId: id } });

    doorA.clearJournal();
    const second = await recipient();
    const updated = await admin.put(`/intercom/numbers/${numberId}`, {
      number: '14',
      name: 'Номер',
      canOpenDoor: false,
      allTerminals: true,
      recipientIds: [second],
    });
    expect(updated.status).toBe(200);
    await settle();

    expect(phonebookTraffic(doorA)).toEqual([]);
    const again = await e2e.prisma.intercomDevicePhonebook.findUniqueOrThrow({ where: { deviceId: id } });
    expect(again.appliedAt.toISOString()).toBe(applied.appliedAt.toISOString());
    expect(again.hash).toBe(applied.hash);
  });

  it('отказ терминала — справочник не залит, люди на месте', async () => {
    const id = await adopt('Дверь отказ', doorA);
    doorA.inject({ kind: 'busy' }, { path: /PhoneNumberRecords/ });
    const userId = await recipient();
    await createNumber({ number: '15', allTerminals: true, recipientIds: [userId] });
    await settle();

    const failed = await admin.get<DeviceDiagnostics>(`/devices/${id}/diagnostics`);
    expect(failed.status).toBe(200);
    expect(failed.body.phonebook).toEqual({
      matches: false,
      line: formatErrorMessage('intercom.phonebookNotApplied', { name: 'Дверь отказ', deviceId: id }),
    });
    expect(doorA.journal.some((entry) => entry.method === 'DELETE' && entry.path.includes('UserInfo'))).toBe(false);

    doorA.clearFaults();
    await settle();
    expect(doorA.intercom.recordsOf().map((record) => record.roomNo)).toEqual(['15']);
    const restored = await admin.get<DeviceDiagnostics>(`/devices/${id}/diagnostics`);
    expect(restored.body.phonebook!.line).toBe(UI_MESSAGES.intercom.phonebookMatches(1));
  });

  it('пароль SIP не в логах и не в ответах API', async () => {
    watchLogs();
    const id = await adopt('Дверь пароль', doorA);
    const password = await e2e.get(SipAccountsRepository).passwordOf(e2e.prisma, id);
    expect(password).toHaveLength(16);

    const put = doorA.journal.find((entry) => entry.method === 'PUT' && entry.path.startsWith('/ISAPI/System/Network/SIP/1'));
    expect(put).toBeDefined();
    expect(new TextDecoder().decode(put!.body).includes(password!)).toBe(true);

    const paths = [`/devices/${id}`, `/devices/${id}/diagnostics`, `/devices/${id}/settings`, `/devices/${id}/status`, '/health', '/intercom/numbers'];
    const bodies: string[] = [];
    for (const path of paths) {
      const res = await admin.get(path);
      bodies.push(JSON.stringify(res.body));
    }
    const leaked = [...logs, ...bodies].some((text) => text.includes(password!));
    expect(leaked).toBe(false);
  });

  it('смена адреса сервера → SIP перезалит', async () => {
    await adopt('Дверь адрес', doorA);
    expect(doorA.intercom.registrar()).toBe('127.0.0.1');

    const config = e2e.get(AppConfigService) as { intercomSipAdvertisedHost: string | null };
    config.intercomSipAdvertisedHost = '203.0.113.10';
    doorA.intercom.clearSent();
    await settle();

    expect(doorA.intercom.registrar()).toBe('203.0.113.10');
    expect(doorA.intercom.sipField('proxy')).toBe('203.0.113.10');
    expect(doorA.intercom.sentRegisters()).toEqual([]);
    expect(UI_MESSAGES.intercom.phonebookMatches(0)).toContain('(совпадает)');
  });
});
