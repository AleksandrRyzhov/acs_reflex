import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { DeviceItem, DoorsCommandResult, NotificationRuleItem, SaveDeviceConnectionDto } from '@reflex/shared';
import type { DomainEventMap } from '../../../common/events/domain-events.map';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { notSupportResponse, startFakeIsapiDevice, type FakeIsapiDevice } from '../../../testing/fake-isapi-device';
import { fakeBotToken, startFakeTelegram, type FakeTelegram } from '../../../testing/fake-telegram';
import { DEVICE_CONNECTION_SETTINGS, type DeviceConnectionSettings } from '../../devices/connection/device-connection.constants';
import { DeviceConnections } from '../../devices/connection/device-connections';
import { DevicesRepository } from '../../devices/devices.repository';
import { DeviceEvents } from '../../devices/events/device-events';
import { DeviceSupervisor } from '../../devices/runtime/device-supervisor';
import { TELEGRAM_API_BASE } from '../telegram/telegram-client';

const MINUTE = 60_000;
const TOKEN = fakeBotToken(800500600, 's');
const CHAT_A = 7101;
const CHAT_B = 7102;

async function until(condition: () => boolean, timeoutMs: number): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error('until: condition not met in time');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/**
 * Системные триггеры сквозь настоящую систему (шаг 168): команда «все двери»
 * на фейковом терминале → `doors.allCommanded` → правила `emergency` →
 * очередь → фейковый Telegram; при пожаре — эвакуационный список PDF.
 */
describe('Системные триггеры (e2e)', () => {
  let e2e: E2eApp;
  let terminal: FakeIsapiDevice;
  let telegram: FakeTelegram;
  let admin: E2eClient;
  let adminName: string;
  let adminId: string;
  let deviceId: string;
  const connectionEvents: DomainEventMap['device.connectionChanged'][] = [];
  const connectionSettings: DeviceConnectionSettings = {
    backoffInitialMs: 0,
    backoffMaxMs: 0,
    lostAuditDelayMs: 60 * MINUTE,
    livenessIntervalMs: 60 * MINUTE,
    offlineGraceMs: 0,
  };

  beforeAll(async () => {
    terminal = startFakeIsapiDevice({ identity: { serialNumber: 'DS-NOTIFY-SYSTEM' } });
    terminal.route('POST', '/ISAPI/Event/notification/subscribeEvent', () => notSupportResponse());
    telegram = await startFakeTelegram();
    telegram.registerBot(TOKEN, { username: 'reflex_system_bot' });
    e2e = await createE2eApp('system-triggers-e2e', {
      override: (builder) =>
        builder
          .overrideProvider(TELEGRAM_API_BASE)
          .useValue(telegram.baseUrl)
          .overrideProvider(DEVICE_CONNECTION_SETTINGS)
          .useValue(connectionSettings),
    });
    admin = e2e.superadmin();
    const user = await e2e.prisma.user.findFirstOrThrow({ where: { isSuperadmin: true } });
    adminName = user.displayName;
    adminId = user.id;
    e2e.get(DomainEventsService).on('device.connectionChanged', (event) => connectionEvents.push(event));

    const created = await admin.post<DeviceItem>('/devices', { name: 'Проходная' });
    expect(created.status).toBe(201);
    deviceId = created.body.id;
    const connection: SaveDeviceConnectionDto = {
      host: '127.0.0.1',
      port: terminal.port,
      scheme: 'http',
      login: terminal.credentials.login,
      password: terminal.credentials.password,
    };
    expect((await admin.put(`/devices/${deviceId}/connection`, connection)).status).toBe(200);
    await tick();
    expect(e2e.get(DeviceConnections).onlineSince(deviceId)).not.toBeNull();

    expect((await admin.put('/telegram/bot', { token: TOKEN, enabled: true })).status).toBe(200);
    const recipient = async (name: string, chatId: number) =>
      (
        await e2e.prisma.notificationRecipient.create({
          data: { name, channel: 'telegram', status: 'active', telegramKind: 'private', chatId: BigInt(chatId) },
        })
      ).id;
    const director = await recipient('Директор', CHAT_A);
    const guard = await recipient('Охрана', CHAT_B);
    // Директор — в обоих правилах: сообщение ему одно.
    for (const [name, recipientIds] of [
      ['Пожар — директору', [director]],
      ['Пожар — охране', [director, guard]],
    ] as const) {
      const rule = await admin.post<NotificationRuleItem>('/notification-rules', {
        name,
        triggers: ['emergency'],
        recipientIds,
      });
      expect(rule.status).toBe(201);
    }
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

  const toChat = (chatId: number) => telegram.sent.filter((sent) => sent.chatId === String(chatId));

  it('holdOpen — сообщение и эвакуационный документ всем правилам emergency ≤ 15 с', async () => {
    const started = Date.now();
    const fire = await admin.post<DoorsCommandResult>('/devices/doors', { command: 'holdOpen' });
    expect(fire.status).toBe(200);
    expect(terminal.doorMode).toBe('alwaysOpen');

    await until(() => toChat(CHAT_A).length > 0 && toChat(CHAT_B).length > 0, 15_000);
    expect(Date.now() - started).toBeLessThanOrEqual(15_000);

    for (const chatId of [CHAT_A, CHAT_B]) {
      const sent = toChat(chatId);
      expect(sent).toHaveLength(1);
      const [message] = sent;
      expect(message!.method).toBe('sendDocument');
      expect(message!.file?.mime).toBe('application/pdf');
      expect(message!.file?.name).toEndWith('.pdf');
      expect(message!.text).toContain(`🔥 <b>Все двери открыты — ${adminName}, `);
      expect(message!.text).toContain('Выполнено на 1 из 1 двери');
      expect(message!.text).toContain('На объекте: 0 чел.');
    }

    // Один документ на все правила: автор — оператор команды, выгрузка «вручную».
    const documents = await e2e.prisma.reportDocument.findMany({ where: { reportType: 'evacuation' } });
    expect(documents).toHaveLength(1);
    expect(documents[0]).toMatchObject({ source: 'manual', generatedByUserId: adminId });
  });

  it('holdClosed и normal — только текст', async () => {
    telegram.sent.length = 0;
    expect((await admin.post('/devices/doors', { command: 'holdClosed' })).status).toBe(200);
    await until(() => toChat(CHAT_A).length > 0 && toChat(CHAT_B).length > 0, 10_000);
    for (const chatId of [CHAT_A, CHAT_B]) {
      const [message] = toChat(chatId);
      expect(message!.method).toBe('sendMessage');
      expect(message!.text).toContain(`🔒 <b>Все двери заблокированы — ${adminName}, `);
    }

    telegram.sent.length = 0;
    expect((await admin.post('/devices/doors', { command: 'normal' })).status).toBe(200);
    await until(() => toChat(CHAT_A).length > 0 && toChat(CHAT_B).length > 0, 10_000);
    for (const chatId of [CHAT_A, CHAT_B]) {
      const [message] = toChat(chatId);
      expect(message!.method).toBe('sendMessage');
      expect(message!.text).toContain(`✅ <b>Двери в обычном режиме — ${adminName}, `);
      expect(message!.file).toBeNull();
    }
    // Новых эвакуационных списков нет: он только при пожаре.
    expect(await e2e.prisma.reportDocument.count({ where: { reportType: 'evacuation' } })).toBe(1);

    // «Открыть на миг» все двери — не авария: сообщения нет.
    telegram.sent.length = 0;
    expect((await admin.post('/devices/doors', { command: 'open' })).status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    expect(telegram.sent).toHaveLength(0);
  });

  it('device.connectionChanged — только переходы на связь и со связи', async () => {
    const mine = () => connectionEvents.filter((event) => event.deviceId === deviceId).map((event) => event.online);
    expect(mine()).toEqual([true]);
    // Проверки связи на связи — не переходы.
    await tick();
    expect(mine()).toEqual([true]);

    await terminal.stop();
    // Проверка связи — с моментом после интервала проверки: терминал молчит.
    const devices = await e2e.get(DevicesRepository).findRuntimeDevices(e2e.prisma);
    e2e.get(DeviceConnections).maintain(devices, Date.now() + 2 * 60 * MINUTE);
    await e2e.get(DeviceConnections).whenIdle();
    expect(mine()).toEqual([true, false]);
  });
});
