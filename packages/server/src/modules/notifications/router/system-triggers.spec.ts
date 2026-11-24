import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { AppException, type DeliveryErrorCode, type HealthProblem, type NotificationRuleItem } from '@reflex/shared';
import type { Prisma } from '../../../../generated/prisma/client';
import type { DomainEventMap } from '../../../common/events/domain-events.map';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { expectRejects } from '../../../testing/expect-rejects';
import { AuthService } from '../../auth/auth.service';
import { EventsPartitionService } from '../../events/events-partition.service';
import { ReportDocumentsService } from '../../reports/documents/report-documents.service';
import { NotificationOutbox, type OutgoingNotification } from '../delivery/notification-outbox';
import { hhmm } from './format-notification';
import {
  DEFAULT_NOTIFICATION_ROUTER_SETTINGS,
  NOTIFICATION_ROUTER_SETTINGS,
  NOTIFICATION_TIME_ZONE,
  type NotificationRouterSettings,
} from './router-settings';
import { ServerHealthFeed } from './server-health-feed';
import { SystemNotifications } from './system-notifications';
import { isapiEventKind } from '../../devices/driver/isapi-event-kinds';

const TZ = 'Europe/Moscow';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Очередь-сборщик: системные триггеры проверяются без транспорта. */
class CollectingOutbox {
  readonly sent: OutgoingNotification[] = [];
  readonly notes: { message: OutgoingNotification; recipientId: string | null; code: DeliveryErrorCode }[] = [];
  registerTransport(): void {}
  enqueue(message: OutgoingNotification): void {
    this.sent.push(message);
  }
  note(message: OutgoingNotification, recipient: { id: string | null }, code: DeliveryErrorCode): void {
    this.notes.push({ message, recipientId: recipient.id, code });
  }
  history() {
    return [];
  }
  stats() {
    return { queued: 0, channels: [] };
  }
  to(recipientId: string): OutgoingNotification[] {
    return this.sent.filter((message) => message.recipientId === recipientId);
  }
}

/** Выгрузка документа, которую тест подменяет: зависнуть или отказать. */
const documents = {
  export: (): Promise<never> => new Promise(() => {}),
};

/**
 * Системные триггеры (шаг 168) на настоящей базе: доменные события подаются
 * напрямую (или настоящим сервисом — блокировка входа), таймер — вызовами
 * `tick` и `checkHealth` с моментом в будущем. Правила — через API.
 */
describe('Системные триггеры', () => {
  let e2e: E2eApp;
  let admin: E2eClient;
  let adminId: string;
  let adminName: string;
  let system: SystemNotifications;
  let events: DomainEventsService;
  const outbox = new CollectingOutbox();
  // Изменяемый: тест старта меняет `startupQuietMs` у того же объекта, что читает SystemNotifications.
  const settings: { -readonly [K in keyof NotificationRouterSettings]: NotificationRouterSettings[K] } = {
    ...DEFAULT_NOTIFICATION_ROUTER_SETTINGS,
    batchMs: HOUR,
    tickMs: HOUR,
    healthIntervalMs: HOUR,
    indexReloadMs: 0,
    startupQuietMs: 0,
    evacuationTimeoutMs: 300,
  };
  /** До создания приложения: старт сервера — не раньше. */
  const beforeStart = Date.now();
  let zoneInside: number;
  let zoneOther: number;

  beforeAll(async () => {
    e2e = await createE2eApp('system-triggers', {
      override: (builder) =>
        builder
          .overrideProvider(NotificationOutbox)
          .useValue(outbox)
          .overrideProvider(NOTIFICATION_TIME_ZONE)
          .useValue(TZ)
          .overrideProvider(NOTIFICATION_ROUTER_SETTINGS)
          .useValue(settings)
          .overrideProvider(ReportDocumentsService)
          .useValue(documents),
    });
    admin = e2e.superadmin();
    const user = await e2e.prisma.user.findFirstOrThrow({ where: { isSuperadmin: true } });
    adminId = user.id;
    adminName = user.displayName;
    system = e2e.get(SystemNotifications);
    events = e2e.get(DomainEventsService);
    zoneInside = (await e2e.prisma.territory.create({ data: { name: 'Офис' } })).id;
    zoneOther = (await e2e.prisma.territory.create({ data: { name: 'Цех' } })).id;
  });

  afterAll(async () => {
    await e2e?.close();
  });

  let chat = 9000;
  async function recipient(name: string): Promise<string> {
    chat += 1;
    return (
      await e2e.prisma.notificationRecipient.create({
        data: { name, channel: 'telegram', status: 'active', telegramKind: 'private', chatId: BigInt(chat) },
      })
    ).id;
  }

  /** Настроенный терминал (адрес, логин, пароль) — связи с ним в тесте нет: фоновая работа выключена. */
  async function device(name: string, data: Partial<Prisma.DeviceUncheckedCreateInput> = {}): Promise<string> {
    const bytes = (length: number) => new Uint8Array(length);
    return (
      await e2e.prisma.device.create({
        data: {
          catalogModel: 'iflow.f-kd-3323pmc',
          name,
          host: '10.0.0.1',
          login: 'admin',
          scheme: 'http',
          passwordNonce: bytes(12),
          passwordCipher: bytes(8),
          passwordTag: bytes(16),
          passwordKeyId: 'k',
          ...data,
        },
      })
    ).id;
  }

  async function rule(body: Record<string, unknown>): Promise<NotificationRuleItem> {
    const created = await admin.post<NotificationRuleItem>('/notification-rules', body);
    expect(created.status).toBe(201);
    return created.body;
  }

  async function connection(deviceId: string, online: boolean, at: number): Promise<void> {
    events.emit('device.connectionChanged', { deviceId, online, at: new Date(at) });
    await system.whenIdle();
  }

  const doors = async (event: Omit<DomainEventMap['doors.allCommanded'], 'actorUserId' | 'at'>) => {
    events.emit('doors.allCommanded', { ...event, actorUserId: adminId, at: new Date() });
    await system.whenIdle();
  };

  it('терминал не на связи дольше порога — сообщение; вернулся — второе; вернулся раньше порога — тишина', async () => {
    const store = await device('Склад');
    const gate = await device('Ворота');
    const security = await recipient('Охрана (связь)');
    await rule({ name: 'Склад не на связи', triggers: ['deviceOffline'], deviceIds: [store, gate], offlineMinutes: 5, recipientIds: [security] });

    const t0 = Date.now();
    await connection(store, false, t0);
    await system.tick(t0 + 4 * MINUTE);
    expect(outbox.to(security)).toHaveLength(0);

    await system.tick(t0 + 5 * MINUTE + 1_000);
    expect(outbox.to(security)).toHaveLength(1);
    const [offline] = outbox.to(security);
    expect(offline!.content).toMatchObject({
      icon: '🔌',
      title: `Терминал «Склад» не на связи 5 мин (с ${hhmm(new Date(t0), TZ)})`,
      priority: 'alarm',
      trigger: 'deviceOffline',
    });
    // Таймер не повторяет сообщение той же потери связи.
    await system.tick(t0 + 30 * MINUTE);
    expect(outbox.to(security)).toHaveLength(1);

    await connection(store, true, t0 + 12 * MINUTE);
    expect(outbox.to(security)).toHaveLength(2);
    expect(outbox.to(security)[1]!.content).toMatchObject({
      icon: '✅',
      title: 'Терминал «Склад» снова на связи (без связи 12 мин)',
    });

    // Ворота вернулись раньше порога — ни «не на связи», ни «снова на связи».
    await connection(gate, false, t0);
    await system.tick(t0 + 3 * MINUTE);
    await connection(gate, true, t0 + 4 * MINUTE);
    await system.tick(t0 + 30 * MINUTE);
    expect(outbox.to(security)).toHaveLength(2);
  });

  it('выключенное устройство и первые 2 минуты после старта — тишина', async () => {
    const disabled = await device('Выключенный', { enabled: false });
    const bare = await device('Ненастроенный', { host: null, login: null, passwordNonce: null, passwordCipher: null, passwordTag: null, passwordKeyId: null });
    const fresh = await device('После старта');
    const watcher = await recipient('Охрана (старт)');
    await rule({ name: 'Старт не на связи', triggers: ['deviceOffline'], deviceIds: [disabled, bare, fresh], offlineMinutes: 1, recipientIds: [watcher] });

    const t0 = Date.now();
    await connection(disabled, false, t0);
    await connection(bare, false, t0);
    await system.tick(t0 + 60 * MINUTE);
    expect(outbox.to(watcher)).toHaveLength(0);

    settings.startupQuietMs = 2 * MINUTE;
    try {
      // Сервер стартовал не раньше `beforeStart`: до его двух минут — тишина, хотя порог в 1 мин прошёл.
      await connection(fresh, false, beforeStart);
      await system.tick(beforeStart + 110_000);
      expect(outbox.to(watcher)).toHaveLength(0);
      await connection(fresh, true, beforeStart + 115_000);
      await system.tick(beforeStart + 60 * MINUTE);
      expect(outbox.to(watcher)).toHaveLength(0);
    } finally {
      settings.startupQuietMs = 0;
    }
  });

  it('два правила с разными порогами срабатывают каждое в свой срок', async () => {
    const lift = await device('Лифтовой холл');
    const early = await recipient('Дежурный');
    const late = await recipient('Начальник охраны');
    await rule({ name: 'Холл 2 мин', triggers: ['deviceOffline'], deviceIds: [lift], offlineMinutes: 2, recipientIds: [early] });
    await rule({ name: 'Холл 10 мин', triggers: ['deviceOffline'], deviceIds: [lift], offlineMinutes: 10, recipientIds: [late] });

    const t0 = Date.now();
    await connection(lift, false, t0);
    await system.tick(t0 + 2 * MINUTE + 1_000);
    expect(outbox.to(early)).toHaveLength(1);
    expect(outbox.to(late)).toHaveLength(0);

    await system.tick(t0 + 10 * MINUTE + 1_000);
    expect(outbox.to(early)).toHaveLength(1);
    expect(outbox.to(late)).toHaveLength(1);
    expect(outbox.to(late)[0]!.content.title).toBe(`Терминал «Лифтовой холл» не на связи 10 мин (с ${hhmm(new Date(t0), TZ)})`);

    // Вернулся — «снова на связи» обоим, каждому от своего правила.
    await connection(lift, true, t0 + 15 * MINUTE);
    expect(outbox.to(early).map((message) => message.content.icon)).toEqual(['🔌', '✅']);
    expect(outbox.to(late).map((message) => message.content.icon)).toEqual(['🔌', '✅']);
  });

  it('фильтр зон правила «не на связи»: терминал другой зоны — тишина', async () => {
    const office = await device('Дверь офиса', { territoryId: zoneInside });
    const shop = await device('Дверь цеха', { territoryId: zoneOther });
    const watcher = await recipient('Охрана офиса');
    await rule({ name: 'Офис не на связи', triggers: ['deviceOffline'], territoryIds: [zoneInside], offlineMinutes: 1, recipientIds: [watcher] });

    const t0 = Date.now();
    await connection(office, false, t0);
    await connection(shop, false, t0);
    await system.tick(t0 + 2 * MINUTE);
    expect(outbox.to(watcher).map((message) => message.content.title)).toEqual([
      `Терминал «Дверь офиса» не на связи 2 мин (с ${hhmm(new Date(t0), TZ)})`,
    ]);
  });

  it('эвакуация не построилась — текст с числом людей', async () => {
    const chief = await recipient('Директор (пожар)');
    await rule({ name: 'Пожар', triggers: ['emergency'], recipientIds: [chief] });

    // Один человек на объекте: вход в зону через дверь.
    const department = await e2e.prisma.department.create({ data: { name: 'Отдел', parentId: null, depth: 0 } });
    const group = await e2e.prisma.accessGroup.create({ data: { name: 'Пожар', slot: 79 } });
    const persona = await e2e.prisma.persona.create({
      data: { lastName: 'Иванов', firstName: 'Иван', searchName: 'иванов иван', departmentId: department.id, accessGroupId: group.id },
    });
    const door = await device('Дверь в офис', { territoryId: zoneInside });
    const occurredAt = new Date(Date.now() - MINUTE);
    await e2e.get(EventsPartitionService).ensurePartitionsFor([occurredAt]);
    await e2e.prisma.event.createMany({
      data: [
        {
          occurredAt,
          deviceId: door,
          serialNo: 1n,
          deviceNameSnapshot: 'Дверь в офис',
          major: 5,
          minor: 0x4b,
          kind: isapiEventKind(5, 0x4b),
          receivedAt: occurredAt,
          personaId: persona.id,
          departmentId: department.id,
          toTerritoryId: zoneInside,
        },
      ],
    });

    // Список не успел за отведённое время.
    documents.export = () => new Promise(() => {});
    await doors({ command: 'holdOpen', accepted: 2, failed: 1 });
    expect(outbox.to(chief)).toHaveLength(1);
    const [slow] = outbox.to(chief);
    expect(slow!.document).toBeUndefined();
    expect(slow!.content).toMatchObject({
      icon: '🔥',
      priority: 'alarm',
      trigger: 'emergency',
      lines: ['Выполнено на 2 из 3 дверей', 'На объекте: 1 чел. Список не сформирован: не успел за 1 с'],
    });
    expect(slow!.content.title).toStartWith(`Все двери открыты — ${adminName}, `);

    // Список отказал — причина из каталога ошибок.
    documents.export = () => Promise.reject(new AppException('reports.tooLarge', { maxRows: 20_000 }));
    await doors({ command: 'holdOpen', accepted: 1, failed: 0 });
    const [, refused] = outbox.to(chief);
    expect(refused!.content.lines[1]).toStartWith('На объекте: 1 чел. Список не сформирован: ');
    expect(refused!.content.lines[1]).toContain('20');
  });

  it('блокировка входа — сообщение с summary журнала', async () => {
    const admins = await recipient('Администратор (входы)');
    await rule({ name: 'Безопасность входа', triggers: ['loginFailures'], recipientIds: [admins] });

    // Перебор одной учётки с 10 адресов: лимит по адресу не исчерпан, учётка блокируется.
    const auth = e2e.get(AuthService);
    for (let i = 0; i < 10; i++) {
      await expectRejects(() => auth.login('ghost', 'НеверныйПароль1!', { ipAddress: `192.0.2.${i + 1}` }));
    }
    await system.whenIdle();

    const [locked] = await e2e.prisma.event.findMany({ where: { type: 'auth.accountLocked' } });
    expect(locked?.summary).toBeTruthy();
    expect(outbox.to(admins)).toHaveLength(1);
    expect(outbox.to(admins)[0]!.content).toMatchObject({
      icon: '🔐',
      title: locked!.summary!,
      priority: 'alarm',
      trigger: 'loginFailures',
    });
  });

  describe('проблемы сервера', () => {
    let problems: HealthProblem[] = [];
    let duty: string;

    beforeAll(async () => {
      e2e.get(ServerHealthFeed).provide(async () => problems);
      duty = await recipient('Администратор (сервер)');
      await rule({ name: 'Проблемы сервера', triggers: ['serverHealth'], recipientIds: [duty] });
    });

    it('первая проверка после старта не шлёт', async () => {
      problems = ['disk.low', 'backup.missing'];
      await system.checkHealth(Date.now());
      await system.checkHealth(Date.now());
      expect(outbox.to(duty)).toHaveLength(0);
    });

    it('новая проблема сервера — сообщение, ушла — сообщение, повтор в 30 мин — тишина; telegramUnreachable не шлётся в Telegram', async () => {
      const t0 = Date.now();
      const titles = () => outbox.to(duty).map((message) => message.content.title);

      // Старая проблема ушла, но о ней не сообщалось — и «устранено» не нужно.
      problems = ['backup.missing', 'clock.untrusted'];
      await system.checkHealth(t0);
      expect(titles()).toEqual(['Сервер: время сервера не подтверждено']);

      problems = ['backup.missing'];
      await system.checkHealth(t0 + MINUTE);
      expect(titles()).toEqual(['Сервер: время сервера не подтверждено', 'Устранено: время сервера не подтверждено']);

      // Вернулась через 10 минут после устранения — тишина; и об её уходе тоже.
      problems = ['backup.missing', 'clock.untrusted'];
      await system.checkHealth(t0 + 11 * MINUTE);
      problems = ['backup.missing'];
      await system.checkHealth(t0 + 12 * MINUTE);
      expect(titles()).toHaveLength(2);

      // Через 30 минут после устранения — снова сообщение.
      problems = ['backup.missing', 'clock.untrusted'];
      await system.checkHealth(t0 + 50 * MINUTE);
      expect(titles()).toHaveLength(3);
      expect(titles()[2]).toBe('Сервер: время сервера не подтверждено');

      // Telegram недоступен — в Telegram об этом не пишут (с шага 170 — почтой).
      problems = ['backup.missing', 'clock.untrusted', 'telegram.unreachable', 'disk.low'];
      await system.checkHealth(t0 + 51 * MINUTE);
      expect(titles()).toHaveLength(4);
      expect(titles()[3]).toBe('Сервер: мало места на диске');
      expect(outbox.to(duty)[3]!.content).toMatchObject({ icon: '⚠️', trigger: 'serverHealth' });

      // Прогноз заполнения карты (шаг 242): тот же путь, свой текст — меньше месяца, затем меньше недели.
      problems = ['backup.missing', 'clock.untrusted', 'telegram.unreachable', 'disk.low', 'disk.fillingSoon'];
      await system.checkHealth(t0 + 52 * MINUTE);
      problems = ['backup.missing', 'clock.untrusted', 'telegram.unreachable', 'disk.low', 'disk.fillingFast'];
      await system.checkHealth(t0 + 53 * MINUTE);
      expect(titles().slice(4)).toEqual([
        'Сервер: по прогнозу место на карте памяти кончится меньше чем через месяц',
        'Сервер: по прогнозу место на карте памяти кончится меньше чем через неделю',
        'Устранено: по прогнозу место на карте памяти кончится меньше чем через месяц',
      ]);
    });
  });
});
