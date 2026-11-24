import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { createSocket } from 'node:dgram';
import type { CurrentUser, DeviceItem, ErrorResponse, IntercomNumberView } from '@reflex/shared';
import { DomainEventsService } from '../../common/events/domain-events.service';
import { createE2eApp, type E2eApp, type E2eClient } from '../../testing/e2e-app';
import { startFakeIsapiDevice, type FakeIsapiDevice } from '../../testing/fake-isapi-device';
import { DEVICE_CONNECTION_SETTINGS, type DeviceConnectionSettings } from '../devices/connection/device-connection.constants';
import { DeviceConnections } from '../devices/connection/device-connections';
import { DeviceEventStreams } from '../devices/events/device-event-streams';
import { DeviceEvents } from '../devices/events/device-events';
import { DeviceSupervisor } from '../devices/runtime/device-supervisor';
import { DeviceTerminalSettings } from '../devices/settings/device-terminal-settings';
import { IntercomCalls } from './calls/intercom-calls';
import { SipStation } from './sip/sip-station';

const MINUTE = 60_000;

const CONNECTION: DeviceConnectionSettings = {
  backoffInitialMs: 0,
  backoffMaxMs: 0,
  lostAuditDelayMs: 60 * MINUTE,
  livenessIntervalMs: 60 * MINUTE,
  offlineGraceMs: 0,
};

async function until(condition: () => boolean | Promise<boolean>, timeoutMs = 8_000): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (!(await condition())) {
    if (performance.now() > deadline) throw new Error('condition not met in time');
    await Bun.sleep(20);
  }
}

/** Свободный UDP-порт: занять на миг и отпустить. */
async function freeUdpPort(): Promise<number> {
  const socket = createSocket('udp4');
  await new Promise<void>((resolve) => socket.bind(0, '127.0.0.1', resolve));
  const { port } = socket.address();
  await new Promise<void>((resolve) => socket.close(() => resolve()));
  return port;
}

/** Порт можно занять — значит, сервер его не держит. */
async function udpPortIsFree(port: number): Promise<boolean> {
  const socket = createSocket('udp4');
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once('error', reject);
      socket.bind(port, '127.0.0.1', resolve);
    });
    return true;
  } catch {
    return false;
  } finally {
    await new Promise<void>((resolve) => socket.close(() => resolve()));
  }
}

const isIntercomPermission = (permission: string) => permission.startsWith('intercom.');

/** Запросы к терминалу про домофонию: SIP, справочник номеров, приоритет вызова. */
const INTERCOM_TRAFFIC = /\/Network\/SIP|PhoneNumberRecords|callPriority/;

/**
 * Домофония скрыта по умолчанию (шаг 283, ADR-0052): с `INTERCOM_ENABLED=false`
 * сервер о ней молчит — маршруты 404, порт SIP свободен, терминалу про SIP и
 * справочник ничего не уходит, «Центр» не звонит; данные остаются.
 */
describe('домофония выключена (e2e)', () => {
  let e2e: E2eApp;
  let admin: E2eClient;
  let fake: FakeIsapiDevice;
  let sipPort: number;
  let deviceId: string;

  beforeAll(async () => {
    sipPort = await freeUdpPort();
    fake = startFakeIsapiDevice({ identity: { serialNumber: 'DS-OFF-0283' }, streamHeartbeatMs: 200 });
    e2e = await createE2eApp('intercom-disabled', {
      config: { intercomEnabled: false, intercomSipPort: sipPort },
      override: (builder) => builder.overrideProvider(DEVICE_CONNECTION_SETTINGS).useValue(CONNECTION),
    });
    admin = e2e.superadmin();

    const created = await admin.post<DeviceItem>('/devices', { name: 'Проходная' });
    expect(created.status).toBe(201);
    deviceId = created.body.id;
    const connection = { host: '127.0.0.1', port: fake.port, scheme: 'http' as const, ...fake.credentials };
    expect((await admin.put(`/devices/${deviceId}/connection`, connection)).status).toBe(200);
    await e2e.prisma.device.update({ where: { id: deviceId }, data: { adoptionState: 'adopted' } });

    // Номер «Центра» с адресатом — как будто заведён, пока домофония была включена.
    const recipient = await e2e.prisma.user.findFirstOrThrow({ where: { isSuperadmin: true } });
    const center = await e2e.prisma.intercomNumber.create({
      data: { number: '10', name: 'Центр', recipients: { create: { userId: recipient.id, slot: 1 } } },
    });
    await e2e.prisma.intercomSettings.upsert({ where: { id: 1 }, create: { id: 1, centerNumberId: center.id }, update: { centerNumberId: center.id } });
    await e2e.prisma.notificationRule.create({ data: { name: 'Вызовы', triggers: { create: [{ trigger: 'intercomCall' }, { trigger: 'intercomMissed' }] } } });

    await settle();
    expect(e2e.get(DeviceConnections).onlineSince(deviceId)).not.toBeNull();
    // Поток открывается со второго прохода: в первом связь ещё проверялась.
    await settle();
    await until(() => e2e.get(DeviceEventStreams).statusOf(deviceId).state === 'live');
    await e2e.get(DeviceEvents).whenIdle();
  }, 30_000);

  afterAll(async () => {
    await e2e?.close();
    await fake?.stop();
  });

  async function settle(): Promise<void> {
    await e2e.get(DeviceSupervisor).runOnce();
    await e2e.get(DeviceConnections).whenIdle();
    await e2e.get(DeviceTerminalSettings).whenIdle();
  }

  it('выключена — каждый маршрут домофонии отвечает 404 feature.disabled', async () => {
    const id = '00000000-0000-4000-8000-000000000000';
    const routes = [
      // IntercomController
      () => admin.get(`/intercom/${deviceId}/status`),
      // IntercomCallsController
      () => admin.get('/intercom/calls/mine'),
      // IntercomMissedCallsController
      () => admin.get('/intercom/calls/missed'),
      // IntercomNumbersController — и изменение: CSRF пройден, дальше функция
      () => admin.get('/intercom/numbers'),
      () => admin.post('/intercom/numbers', { number: '11', name: 'Охрана', canOpenDoor: false, allTerminals: true, recipientIds: [] }),
      // UserIntercomNumbersController
      () => admin.get(`/users/${id}/intercom-numbers`),
    ];
    for (const route of routes) {
      const res = await route();
      expect(res.status).toBe(404);
      expect((res.body as ErrorResponse).code).toBe('feature.disabled');
      expect((res.body as ErrorResponse).params).toEqual({ feature: 'intercom' });
    }
    expect(await e2e.prisma.intercomNumber.count()).toBe(1);
  });

  it('выключена — аноним получает 401, а не 404', async () => {
    const res = await e2e.anonymous().get<ErrorResponse>('/intercom/numbers');
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('auth.sessionExpired');
  });

  it('выключена — SIP-станция не занимает порт', async () => {
    expect(e2e.get(SipStation).listening).toBe(false);
    expect(await udpPortIsFree(sipPort)).toBe(true);
  });

  it('выключена — в /auth/me нет прав intercom.*, features.intercom = false', async () => {
    const me = await admin.get<CurrentUser>('/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.features).toEqual({ intercom: false });
    expect(me.body.permissions.filter(isIntercomPermission)).toEqual([]);
    // У суперадмина остальной каталог на месте.
    expect(me.body.permissions).toContain('devices.view');

    const operator = await e2e.operator(['intercom.use', 'intercom.manage']);
    const own = await operator.get<CurrentUser>('/auth/me');
    expect(own.body.features).toEqual({ intercom: false });
    expect(own.body.permissions.filter(isIntercomPermission)).toEqual([]);
    // Подразумеваемое право другой функции остаётся: маршруты устройств его по-прежнему пускают.
    expect(own.body.permissions).toContain('devices.view');
    // В БД права оператора не тронуты.
    expect((await e2e.prisma.userPermission.findMany({ where: { userId: own.body.id } })).map((row) => row.permission).sort()).toEqual([
      'intercom.manage',
      'intercom.use',
    ]);
  });

  it('выключена — терминалу не уходят запросы SIP и телефонной книги', async () => {
    // Журнал фейка — с самого подключения: принятие и первый проход настроек тоже в счёт.
    // Смена номеров и повторная проверка настроек: при включённой домофонии это залив справочника и SIP.
    await e2e.prisma.intercomNumber.create({ data: { number: '12', name: 'Склад' } });
    await e2e.get(DeviceTerminalSettings).whenIdle();
    await settle();
    await settle();

    expect(fake.journal.filter((entry) => INTERCOM_TRAFFIC.test(entry.path))).toEqual([]);
    expect(fake.journal.length).toBeGreaterThan(0);
    // Тик настроек терминала прошёл — и не тронул домофонию.
    expect(e2e.get(DeviceTerminalSettings).statusOf(deviceId).checkedAt).not.toBeNull();
    expect(await e2e.prisma.intercomSipAccount.count()).toBe(0);
    expect(await e2e.prisma.intercomDevicePhonebook.count()).toBe(0);

    const diagnostics = await admin.get<{ sip: unknown; phonebook: unknown }>(`/devices/${deviceId}/diagnostics`);
    expect(diagnostics.status).toBe(200);
    expect(diagnostics.body.sip).toBeNull();
    expect(diagnostics.body.phonebook).toBeNull();
  });

  it('выключена — вызов «Центр» от терминала не создаёт звонка, пропущенного и уведомления', async () => {
    const states: unknown[] = [];
    const off = e2e.get(DomainEventsService).on('intercom.callStateChanged', (event) => void states.push(event));
    try {
      fake.ring();
      await Bun.sleep(500);
      fake.cancelCall();
      await Bun.sleep(300);
      await e2e.get(DeviceEvents).whenIdle();
    } finally {
      off();
    }

    expect(e2e.get(IntercomCalls).state.calls).toBe(0);
    expect(states).toEqual([]);
    expect(await e2e.prisma.intercomMissedCall.count()).toBe(0);
    expect(await e2e.prisma.event.count({ where: { type: { startsWith: 'intercom.call' } } })).toBe(0);
    expect(await e2e.prisma.notificationOutboxMessage.count()).toBe(0);
  });
});

describe('домофония: выключить и включить обратно (e2e)', () => {
  let e2e: E2eApp;
  let operatorId: string;
  let numberId: string;
  let ruleId: string;

  beforeAll(async () => {
    e2e = await createE2eApp('intercom-toggle', { config: { intercomEnabled: true } });
  });

  afterAll(async () => {
    await e2e?.close();
  });

  it('включена — права и features.intercom на месте', async () => {
    const operator = await e2e.operator(['intercom.manage']);
    const me = await operator.get<CurrentUser>('/auth/me');
    operatorId = me.body.id;
    expect(me.body.features).toEqual({ intercom: true });
    expect(me.body.permissions).toContain('intercom.manage');

    const admin = await e2e.superadmin().get<CurrentUser>('/auth/me');
    expect(admin.body.features).toEqual({ intercom: true });
    expect(admin.body.permissions).toEqual(expect.arrayContaining(['intercom.manage', 'intercom.use']));

    const created = await operator.post<IntercomNumberView>('/intercom/numbers', {
      number: '21',
      name: 'Охрана',
      canOpenDoor: false,
      allTerminals: true,
      recipientIds: [operatorId],
    });
    expect(created.status).toBe(201);
    numberId = created.body.id;
    ruleId = (await e2e.prisma.notificationRule.create({ data: { name: 'Вызовы охраны', triggers: { create: { trigger: 'intercomCall' } } } })).id;
  });

  it('выключена, затем включена — номера, право в роли и правило рассылки на месте', async () => {
    e2e = await e2e.restart({ intercomEnabled: false });
    const off = await e2e.clientOf(operatorId);
    const hidden = await off.get<CurrentUser>('/auth/me');
    expect(hidden.body.features).toEqual({ intercom: false });
    expect(hidden.body.permissions.filter(isIntercomPermission)).toEqual([]);
    expect((await off.get<ErrorResponse>('/intercom/numbers')).body.code).toBe('feature.disabled');
    // Данные заморожены, а не удалены.
    expect(await e2e.prisma.intercomNumber.count({ where: { id: numberId } })).toBe(1);
    expect(await e2e.prisma.userPermission.count({ where: { userId: operatorId, permission: 'intercom.manage' } })).toBe(1);

    e2e = await e2e.restart({ intercomEnabled: true });
    const on = await e2e.clientOf(operatorId);
    const shown = await on.get<CurrentUser>('/auth/me');
    expect(shown.body.features).toEqual({ intercom: true });
    expect(shown.body.permissions).toContain('intercom.manage');
    const numbers = await on.get<IntercomNumberView[]>('/intercom/numbers');
    expect(numbers.status).toBe(200);
    expect(numbers.body.map((number) => number.id)).toEqual([numberId]);
    expect(numbers.body[0]!.recipients.map((recipient) => recipient.userId)).toEqual([operatorId]);
    const rule = await e2e.prisma.notificationRule.findUniqueOrThrow({ where: { id: ruleId }, include: { triggers: true } });
    expect(rule.triggers.map((trigger) => trigger.trigger)).toEqual(['intercomCall']);
  });
});
