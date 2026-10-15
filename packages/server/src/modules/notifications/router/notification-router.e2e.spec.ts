import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { DeviceItem, NotificationRuleItem, SaveDeviceConnectionDto } from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { notSupportResponse, startFakeIsapiDevice, type FakeIsapiDevice } from '../../../testing/fake-isapi-device';
import { fakeBotToken, startFakeTelegram, type FakeTelegram } from '../../../testing/fake-telegram';
import { DEVICE_CONNECTION_SETTINGS, type DeviceConnectionSettings } from '../../devices/connection/device-connection.constants';
import { DeviceConnections } from '../../devices/connection/device-connections';
import { DEFAULT_DEVICE_EVENT_SETTINGS, DEVICE_EVENT_SETTINGS, DeviceEvents } from '../../devices/events/device-events';
import { DeviceSupervisor } from '../../devices/runtime/device-supervisor';
import { TELEGRAM_API_BASE } from '../telegram/telegram-client';

const MINUTE = 60_000;
const TOKEN = fakeBotToken(800400100, 'n');
const CHAT_ID = 7001;

async function until(condition: () => boolean, timeoutMs: number): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error('until: condition not met in time');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/**
 * Сквозной путь рассылки (шаг 164): фейковый терминал отдаёт проход → приём
 * пишет строку → `journal.committed` → маршрутизатор → очередь → транспорт →
 * сообщение в фейковом Telegram. Пакет маршрутизатора — настоящий (500 мс).
 */
describe('Маршрутизатор событий (e2e)', () => {
  let e2e: E2eApp;
  let terminal: FakeIsapiDevice;
  let telegram: FakeTelegram;
  let admin: E2eClient;
  const connectionSettings: DeviceConnectionSettings = {
    backoffInitialMs: 0,
    backoffMaxMs: 0,
    lostAuditDelayMs: 60 * MINUTE,
    livenessIntervalMs: 60 * MINUTE,
    offlineGraceMs: 0,
  };

  beforeAll(async () => {
    terminal = startFakeIsapiDevice({ identity: { serialNumber: 'DS-NOTIFY-ROUTER' } });
    // Выборки — тестовые: без сигналов потока.
    terminal.route('POST', '/ISAPI/Event/notification/subscribeEvent', () => notSupportResponse());
    telegram = await startFakeTelegram();
    telegram.registerBot(TOKEN, { username: 'reflex_router_bot' });
    e2e = await createE2eApp('notification-router-e2e', {
      override: (builder) =>
        builder
          .overrideProvider(TELEGRAM_API_BASE)
          .useValue(telegram.baseUrl)
          .overrideProvider(DEVICE_CONNECTION_SETTINGS)
          .useValue(connectionSettings)
          .overrideProvider(DEVICE_EVENT_SETTINGS)
          .useValue({ ...DEFAULT_DEVICE_EVENT_SETTINGS, pollIntervalMs: 60 * MINUTE }),
    });
    admin = e2e.superadmin();
  });

  afterAll(async () => {
    await e2e?.close();
    await terminal?.stop();
    await telegram?.stop();
  });

  async function tick(): Promise<void> {
    await e2e.get(DeviceSupervisor).runOnce();
    await e2e.get(DeviceConnections).whenIdle();
    await e2e.get(DeviceEvents).whenIdle();
  }

  it('проход на терминале → сообщение в Telegram ≤ 5 с', async () => {
    // Терминал: подключён и принят, курсор — в конце пустого журнала.
    const created = await admin.post<DeviceItem>('/devices', { name: 'Проходная' });
    expect(created.status).toBe(201);
    const connection: SaveDeviceConnectionDto = {
      host: '127.0.0.1',
      port: terminal.port,
      scheme: 'http',
      login: terminal.credentials.login,
      password: terminal.credentials.password,
    };
    expect((await admin.put(`/devices/${created.body.id}/connection`, connection)).status).toBe(200);
    await tick();
    await e2e.prisma.device.update({ where: { id: created.body.id }, data: { adoptionState: 'adopted' } });
    await tick();

    const department = await e2e.prisma.department.create({ data: { name: 'Цех', parentId: null, depth: 0 } });
    const group = await e2e.prisma.accessGroup.create({ data: { name: 'Рассылки', slot: 78 } });
    const persona = await e2e.prisma.persona.create({
      data: {
        lastName: 'Сидорова',
        firstName: 'Анна',
        gender: 'female',
        searchName: 'сидорова анна',
        departmentId: department.id,
        accessGroupId: group.id,
      },
    });

    expect((await admin.put('/telegram/bot', { token: TOKEN, enabled: true })).status).toBe(200);
    const recipient = await e2e.prisma.notificationRecipient.create({
      data: { name: 'Директор', channel: 'telegram', status: 'active', telegramKind: 'private', chatId: BigInt(CHAT_ID) },
    });
    const rule = await admin.post<NotificationRuleItem>('/notification-rules', {
      name: 'Все проходы',
      triggers: ['passage'],
      recipientIds: [recipient.id],
    });
    expect(rule.status).toBe(201);

    const started = Date.now();
    terminal.addEvents({
      major: 5,
      minor: 0x4b,
      doorNo: 1,
      employeeNoString: String(persona.terminalNo),
      cardNo: '0012345678',
      time: new Date(Math.floor(started / 1000) * 1000),
    });
    await e2e.get(DeviceEvents).fetchOnce(created.body.id);
    const toChat = () => telegram.sent.filter((sent) => sent.chatId === String(CHAT_ID));
    await until(() => toChat().length > 0, 5_000);
    expect(Date.now() - started).toBeLessThanOrEqual(5_000);

    const [message] = toChat();
    expect(message!.text).toContain('🔹 <b>Сидорова Анна прошла</b>');
    expect(message!.text).toContain('Проходная');
    // Номер карты не уходит в Telegram никогда (ADR-0032, п. 4).
    expect(message!.text).not.toContain('0012345678');
  });
});
