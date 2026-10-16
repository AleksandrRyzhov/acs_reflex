import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import { isoWeekday, zonedDateString, type DeliveryErrorCode, type NotificationRuleItem } from '@reflex/shared';
import type { CommittedTerminalRow } from '../../../common/events/domain-events.map';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { NotificationOutbox, type OutgoingNotification } from '../delivery/notification-outbox';
import { hhmm } from './format-notification';
import { NotificationRouter } from './notification-router';
import {
  DEFAULT_NOTIFICATION_ROUTER_SETTINGS,
  NOTIFICATION_ROUTER_SETTINGS,
  NOTIFICATION_TIME_ZONE,
} from './router-settings';

const TZ = 'Europe/Moscow';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Очередь-сборщик: маршрутизатор проверяется без транспорта. */
class CollectingOutbox {
  readonly sent: OutgoingNotification[] = [];
  readonly notes: { message: OutgoingNotification; recipientId: string | null; code: DeliveryErrorCode }[] = [];
  registerTransport(): void {}
  onStopping(): void {}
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
  clear(): void {
    this.sent.length = 0;
    this.notes.length = 0;
  }
}

/**
 * Маршрутизатор (шаг 164) на настоящей базе: доменные события подаются
 * напрямую, пакет и таймер — вызовами `flush` и `tick` с моментом в будущем.
 * Правила — через API: так их изменение доходит до индекса аудитом.
 */
describe('Маршрутизатор событий', () => {
  let e2e: E2eApp;
  let admin: E2eClient;
  const outbox = new CollectingOutbox();
  let ivanId: string;
  let mariaId: string;
  let recipientA: string;
  let recipientB: string;
  let blockedRecipient: string;
  let deviceId: string;
  let otherDeviceId: string;
  let sensorDeviceId: string;
  const zones: Record<'office' | 'store' | 'hall', number> = { office: 0, store: 0, hall: 0 };
  const departments: Record<'plant' | 'shop' | 'other', string> = { plant: '', shop: '', other: '' };

  beforeAll(async () => {
    e2e = await createE2eApp('notification-router', {
      override: (builder) =>
        builder
          .overrideProvider(NotificationOutbox)
          .useValue(outbox)
          .overrideProvider(NOTIFICATION_TIME_ZONE)
          .useValue(TZ)
          .overrideProvider(NOTIFICATION_ROUTER_SETTINGS)
          .useValue({
            ...DEFAULT_NOTIFICATION_ROUTER_SETTINGS,
            // Пакет и таймер — вызовами теста; индекс — сразу после изменения.
            batchMs: HOUR,
            tickMs: HOUR,
            indexReloadMs: 0,
          }),
    });
    admin = e2e.superadmin();
    const prisma = e2e.prisma;

    departments.plant = (await prisma.department.create({ data: { name: 'Завод', parentId: null, depth: 0 } })).id;
    departments.shop = (await prisma.department.create({ data: { name: 'Цех', parentId: departments.plant, depth: 1 } })).id;
    departments.other = (await prisma.department.create({ data: { name: 'Офис', parentId: null, depth: 0 } })).id;
    const group = await prisma.accessGroup.create({ data: { name: 'Рассылки', slot: 77 } });
    const persona = (lastName: string, firstName: string, gender: 'male' | 'female') =>
      prisma.persona.create({
        data: {
          lastName,
          firstName,
          gender,
          searchName: `${lastName} ${firstName}`.toLowerCase(),
          departmentId: departments.shop,
          accessGroupId: group.id,
        },
      });
    ivanId = (await persona('Иванов', 'Иван', 'male')).id;
    mariaId = (await persona('Петрова', 'Мария', 'female')).id;

    for (const key of ['office', 'store', 'hall'] as const) {
      zones[key] = (await prisma.territory.create({ data: { name: key } })).id;
    }
    deviceId = (await prisma.device.create({ data: { name: 'Главный вход' } })).id;
    otherDeviceId = (await prisma.device.create({ data: { name: 'Склад' } })).id;
    sensorDeviceId = (
      await prisma.device.create({
        data: {
          name: 'Дверь с датчиком',
          passageConfirmation: 'doorSensor',
          passageConfirmationSince: new Date(Date.now() - HOUR),
        },
      })
    ).id;

    const recipient = async (name: string, chatId: number, status: 'active' | 'blocked' = 'active') =>
      (
        await prisma.notificationRecipient.create({
          data: { name, channel: 'telegram', status, telegramKind: 'private', chatId: BigInt(chatId) },
        })
      ).id;
    recipientA = await recipient('Директор', 5001);
    recipientB = await recipient('Охрана', 5002);
    blockedRecipient = await recipient('Ушедший', 5003, 'blocked');
  });

  afterAll(async () => {
    await e2e?.close();
  });

  beforeEach(() => {
    outbox.clear();
  });

  // Правила одного теста не задевают следующий: удаление — через API, с аудитом, как в жизни.
  afterEach(async () => {
    const rules = await admin.get<NotificationRuleItem[]>('/notification-rules');
    for (const rule of rules.body) await admin.delete(`/notification-rules/${rule.id}`);
  });

  const router = () => e2e.get(NotificationRouter);
  const domainEvents = () => e2e.get(DomainEventsService);

  async function rule(body: Record<string, unknown>): Promise<NotificationRuleItem> {
    const created = await admin.post<NotificationRuleItem>('/notification-rules', {
      triggers: ['passage'],
      recipientIds: [recipientA],
      ...body,
    });
    expect(created.status).toBe(201);
    return created.body;
  }

  let serial = 1000n;
  /** Строка терминала «сейчас»: доступ по лицу Иванова, без направления. */
  function row(extra: Partial<CommittedTerminalRow> = {}): CommittedTerminalRow {
    serial += 1n;
    const occurredAt = new Date(Math.floor(Date.now() / 1000) * 1000);
    return {
      occurredAt,
      serialNo: serial,
      major: 0x5,
      minor: 0x4b,
      personaId: ivanId,
      departmentId: departments.shop,
      fromTerritoryId: null,
      toTerritoryId: null,
      cardNo: null,
      deviceUserName: null,
      receivedAt: occurredAt,
      photoKey: { deviceId, serialNo: serial, deviceTime: occurredAt },
      ...extra,
    };
  }

  async function committed(rows: readonly CommittedTerminalRow[], device = deviceId): Promise<void> {
    domainEvents().emit('journal.committed', { deviceId: device, rows });
    await router().flush();
  }

  const titles = () => outbox.sent.map((message) => message.content.title);

  it('приход и уход по направлению', async () => {
    await rule({ name: 'Приход и уход', triggers: ['arrival', 'departure'] });
    await committed([
      row({ toTerritoryId: zones.office }),
      row({ personaId: mariaId, toTerritoryId: zones.office }),
      row({ fromTerritoryId: zones.office }),
      // Между зонами — не приход и не уход.
      row({ fromTerritoryId: zones.office, toTerritoryId: zones.store }),
    ]);
    expect(titles()).toEqual(['Иванов Иван пришёл', 'Петрова Мария пришла', 'Иванов Иван ушёл']);
    expect(outbox.sent[0]!.content.lines[0]).toBe('Главный вход · Снаружи → office');
    expect(outbox.sent[0]).toMatchObject({ recipientId: recipientA, source: { kind: 'rule', label: 'Приход и уход' } });
  });

  it('фильтр подразделения — на момент прохода, с вложенными', async () => {
    await rule({ name: 'Завод', departmentIds: [departments.plant] });
    // Сотрудник сейчас в «Цехе», но строка помнит подразделение на момент прохода.
    await committed([row({ departmentId: departments.shop }), row({ departmentId: departments.other })]);
    expect(outbox.sent).toHaveLength(1);
    expect(outbox.sent[0]!.content.title).toBe('Иванов Иван прошёл');
  });

  it('фильтр зоны — откуда или куда', async () => {
    await rule({ name: 'Офис', territoryIds: [zones.office] });
    await committed([
      row({ fromTerritoryId: zones.office, toTerritoryId: zones.store }),
      row({ fromTerritoryId: zones.store, toTerritoryId: zones.office }),
      row({ fromTerritoryId: zones.store, toTerritoryId: zones.hall }),
    ]);
    expect(outbox.sent.map((message) => message.content.lines[0])).toEqual([
      'Главный вход · office → store',
      'Главный вход · store → office',
    ]);
  });

  it('вне расписания — не отправляется', async () => {
    const today = isoWeekday(zonedDateString(new Date(), TZ)) + 1;
    const schedule = async (name: string, weekdays: number[]) =>
      (
        await e2e.prisma.schedule.create({
          data: {
            name,
            intervals: { create: weekdays.map((weekday) => ({ weekday, startMinute: 0, endMinute: 1440, slot: 1 })) },
          },
        })
      ).id;
    const todaySchedule = await schedule('Сегодня', [today]);
    const otherDays = await schedule(
      'Другие дни',
      [1, 2, 3, 4, 5, 6, 7].filter((weekday) => weekday !== today),
    );
    await rule({ name: 'Сегодня', activeScheduleId: todaySchedule });
    await rule({ name: 'Другие дни', activeScheduleId: otherDays, recipientIds: [recipientB] });
    await committed([row()]);
    expect(outbox.sent.map((message) => message.source.label)).toEqual(['Сегодня']);
  });

  it('дверь по датчику: confirmed — отправлено, abandoned — нет, без итога 10 мин — нет', async () => {
    await rule({ name: 'Проходы и отказы', triggers: ['passage', 'denied'] });
    const [confirmed, abandoned, undecided] = [row(), row(), row()];
    const denied = row({ minor: 0x06 });
    await committed([confirmed, abandoned, undecided, denied], sensorDeviceId);
    // Отказ не ждёт датчика; доступы — ждут.
    expect(titles()).toEqual(['Иванов Иван: отказ в доступе']);
    expect(router().waitingCount).toBe(3);

    domainEvents().emit('passage.decided', {
      outcomes: [
        { deviceId: sensorDeviceId, occurredAt: confirmed.occurredAt, serialNo: confirmed.serialNo, outcome: 'confirmed' },
        { deviceId: sensorDeviceId, occurredAt: abandoned.occurredAt, serialNo: abandoned.serialNo, outcome: 'abandoned' },
      ],
    });
    await router().flush();
    expect(titles()).toEqual(['Иванов Иван: отказ в доступе', 'Иванов Иван прошёл']);
    expect(outbox.sent[1]!.content.lines[0]).toBe('Дверь с датчиком');

    await router().tick(Date.now() + 10 * MINUTE - 5_000);
    expect(router().waitingCount).toBe(1);
    await router().tick(Date.now() + 10 * MINUTE + 1_000);
    expect(router().waitingCount).toBe(0);
    expect(outbox.sent).toHaveLength(2);
    expect(outbox.notes.map((note) => note.code)).toEqual(['noDoorOutcome']);
  });

  it('старше 6 ч — одна сводка', async () => {
    await rule({ name: 'Склад', deviceIds: [otherDeviceId] });
    const old = (hoursAgo: number) => row({ occurredAt: new Date(Math.floor(Date.now() / MINUTE) * MINUTE - hoursAgo * HOUR) });
    await committed([old(7), old(8), old(9)], otherDeviceId);
    expect(outbox.sent).toEqual([]);

    await router().tick(Date.now() + 29_000);
    expect(outbox.sent).toEqual([]);
    await router().tick(Date.now() + 31_000);
    expect(outbox.sent).toHaveLength(1);
    // Период — от самого старого до самого нового: 9 и 7 часов назад.
    expect(outbox.sent[0]!.content.title).toStartWith('Получено 3 события терминала «Склад» за время без связи (');
    expect(outbox.sent[0]!.content.title).toContain(`${hhmm(new Date(Math.floor(Date.now() / MINUTE) * MINUTE - 7 * HOUR), TZ)})`);
    expect(outbox.sent[0]!.recipientId).toBe(recipientA);
  });

  it('повтор строки — одно сообщение', async () => {
    await rule({ name: 'Проходы' });
    const once = row();
    await committed([once]);
    await committed([once]);
    expect(outbox.sent).toHaveLength(1);
  });

  it('два правила одного получателя — одно сообщение', async () => {
    await rule({ name: 'Б — проходы', triggers: ['passage'] });
    await rule({ name: 'А — приход', triggers: ['arrival'] });
    await committed([row({ toTerritoryId: zones.office })]);
    expect(outbox.sent).toHaveLength(1);
    // Первое по имени правило — его сообщение и его текст.
    expect(outbox.sent[0]!.source.label).toBe('А — приход');
    expect(outbox.sent[0]!.content.title).toBe('Иванов Иван пришёл');
    expect(outbox.notes).toEqual([
      expect.objectContaining({ recipientId: recipientA, code: 'duplicate' }),
    ]);
    expect(outbox.notes[0]!.message.source.label).toBe('Б — проходы');
  });

  it('выключенное правило и неактивный получатель — тишина', async () => {
    await rule({ name: 'Выключено', enabled: false });
    await rule({ name: 'Получатель ушёл', recipientIds: [blockedRecipient] });
    await committed([row()]);
    expect(outbox.sent).toEqual([]);
    expect(outbox.notes).toEqual([]);
  });

  it('изменение правила подхватывается без перезапуска', async () => {
    const created = await rule({ name: 'Двери', deviceIds: [deviceId] });
    await committed([row()], otherDeviceId);
    expect(outbox.sent).toEqual([]);

    const updated = await admin.put(`/notification-rules/${created.id}`, {
      name: 'Двери',
      triggers: ['passage'],
      deviceIds: [otherDeviceId],
      recipientIds: [recipientA],
    });
    expect(updated.status).toBe(200);
    await committed([row()], otherDeviceId);
    expect(titles()).toEqual(['Иванов Иван прошёл']);
  });
});
