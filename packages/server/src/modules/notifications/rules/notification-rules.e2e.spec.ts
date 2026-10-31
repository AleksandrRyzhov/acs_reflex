import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { ErrorResponse, NotificationRecipientItem, NotificationRuleItem } from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../../testing/e2e-app';
import { fakeBotToken, startFakeTelegram, type FakeTelegram } from '../../../testing/fake-telegram';
import { TELEGRAM_API_BASE } from '../telegram/telegram-client';

const TOKEN = fakeBotToken(800500600, 'r');

async function until(condition: () => boolean, timeoutMs: number): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error('until: condition not met in time');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/**
 * Правила событий — `/notification-rules` (шаг 163, ADR-0032, п. 4–5).
 * Получатели и расписания — прямо в БД: подключение Telegram здесь не нужно,
 * правило принимает получателя любого статуса.
 */
describe('Правила рассылки — /notification-rules (e2e)', () => {
  let e2e: E2eApp;
  let telegram: FakeTelegram;
  let admin: E2eClient;
  let departmentId: string;
  let personaId: string;
  let deviceId: string;
  let territoryId: number;
  let directorId: string;
  let guardId: string;

  beforeAll(async () => {
    // Фейковый Telegram — для «Отправить тест» (шаг 165).
    telegram = await startFakeTelegram();
    telegram.registerBot(TOKEN, { username: 'reflex_rules_bot' });
    e2e = await createE2eApp('notification-rules', {
      override: (builder) => builder.overrideProvider(TELEGRAM_API_BASE).useValue(telegram.baseUrl),
    });
    admin = e2e.superadmin();

    departmentId = (await e2e.prisma.department.create({ data: { name: 'Склад', parentId: null, depth: 0 } })).id;
    const groupId = (await e2e.prisma.accessGroup.create({ data: { name: 'Правила', slot: 41 } })).id;
    personaId = (
      await e2e.prisma.persona.create({
        data: {
          lastName: 'Иванов',
          firstName: 'Иван',
          middleName: 'Иванович',
          searchName: 'иванов иван иванович',
          departmentId,
          accessGroupId: groupId,
        },
      })
    ).id;
    deviceId = (await e2e.prisma.device.create({ data: { catalogModel: 'iflow.f-kd-3323pmc', name: 'Главный вход' } })).id;
    territoryId = (await e2e.prisma.territory.create({ data: { name: 'Офис' } })).id;
    directorId = await recipient('Директор');
    guardId = await recipient('Охрана');
  });

  afterAll(async () => {
    await e2e?.close();
    await telegram?.stop();
  });

  async function recipient(name: string): Promise<string> {
    const created = await e2e.prisma.notificationRecipient.create({
      data: { name, channel: 'telegram', status: 'unlinked', telegramKind: 'private' },
    });
    return created.id;
  }

  async function create(client: E2eClient, body: Record<string, unknown>) {
    return client.post<NotificationRuleItem & ErrorResponse>('/notification-rules', {
      triggers: ['arrival'],
      recipientIds: [directorId],
      ...body,
    });
  }

  it('права', async () => {
    expect((await e2e.anonymous().get('/notification-rules')).status).toBe(401);

    const nobody = await e2e.operator([]);
    expect((await nobody.get('/notification-rules')).status).toBe(403);

    const viewer = await e2e.operator(['notifications.view']);
    expect((await viewer.get('/notification-rules')).status).toBe(200);
    expect((await create(viewer, { name: 'Чтение' })).status).toBe(403);

    const manager = await e2e.operator(['notifications.manage', 'journal.view']);
    const created = await create(manager, { name: 'Права' });
    expect(created.status).toBe(201);
    expect((await viewer.get(`/notification-rules/${created.body.id}`)).status).toBe(200);
    expect((await viewer.put(`/notification-rules/${created.body.id}/enabled`, { enabled: false })).status).toBe(403);
    expect((await viewer.delete(`/notification-rules/${created.body.id}`)).status).toBe(403);
  });

  it('создание и чтение со связями', async () => {
    const schedule = await e2e.prisma.schedule.create({ data: { name: 'Рабочие часы' } });

    const created = await create(admin, {
      name: '  Иванов пришёл  ',
      triggers: ['departure', 'arrival'],
      personaIds: [personaId, personaId],
      departmentIds: [departmentId],
      deviceIds: [deviceId],
      territoryIds: [territoryId],
      activeScheduleId: schedule.id,
      attachPhoto: true,
      recipientIds: [guardId, directorId],
    });

    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      name: 'Иванов пришёл',
      enabled: true,
      triggers: ['arrival', 'departure'],
      personas: [{ id: personaId, name: 'Иванов Иван Иванович', deleted: false }],
      departments: [{ id: departmentId, name: 'Склад' }],
      devices: [{ id: deviceId, name: 'Главный вход' }],
      territories: [{ id: territoryId, name: 'Офис', hidden: false }],
      activeSchedule: { id: schedule.id, name: 'Рабочие часы' },
      attachPhoto: true,
      offlineMinutes: 5,
      recipients: [
        { id: directorId, name: 'Директор', channel: 'telegram', status: 'unlinked' },
        { id: guardId, name: 'Охрана', channel: 'telegram', status: 'unlinked' },
      ],
    });

    const read = await admin.get<NotificationRuleItem>(`/notification-rules/${created.body.id}`);
    expect(read.body).toEqual(created.body);
    const list = await admin.get<NotificationRuleItem[]>('/notification-rules');
    expect(list.body.find((rule) => rule.id === created.body.id)).toEqual(created.body);

    // Счётчик «используется» у получателя считает правила.
    const recipients = await admin.get<NotificationRecipientItem[]>('/notification-recipients');
    expect(recipients.body.find((item) => item.id === guardId)?.ruleCount).toBe(1);

    const taken = await create(admin, { name: 'Иванов пришёл' });
    expect(taken.status).toBe(409);
    expect(taken.body.code).toBe('notificationRule.nameTaken');
    expect(taken.body.fieldErrors?.name).toBeDefined();
  });

  it('PUT заменяет связи целиком', async () => {
    const created = await create(admin, {
      name: 'Замена',
      personaIds: [personaId],
      deviceIds: [deviceId],
      recipientIds: [directorId, guardId],
    });

    const updated = await admin.put<NotificationRuleItem>(`/notification-rules/${created.body.id}`, {
      name: 'Замена',
      triggers: ['deviceOffline'],
      territoryIds: [territoryId],
      offlineMinutes: 15,
      recipientIds: [guardId],
    });

    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({
      triggers: ['deviceOffline'],
      personas: [],
      departments: [],
      devices: [],
      territories: [{ id: territoryId }],
      offlineMinutes: 15,
      recipients: [{ id: guardId }],
    });
    expect(await e2e.prisma.notificationRuleTrigger.count({ where: { ruleId: created.body.id } })).toBe(1);
    expect(await e2e.prisma.notificationRulePersona.count({ where: { ruleId: created.body.id } })).toBe(0);
    expect(await e2e.prisma.notificationRuleRecipient.count({ where: { ruleId: created.body.id } })).toBe(1);
  });

  it('триггер вне прав редактора — 403 и при создании, и при изменении чужого правила', async () => {
    // journal.view есть, users.view (вход в систему) — нет.
    const editor = await e2e.operator(['notifications.manage', 'journal.view']);

    const forbidden = await create(editor, { name: 'Чужие входы', triggers: ['loginFailures'] });
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.code).toBe('notificationRule.triggerForbidden');
    expect(forbidden.body.params).toMatchObject({ trigger: 'loginFailures' });

    // Правило администратора с событием, которое редактор не вправе видеть.
    const foreign = await create(admin, { name: 'Подозрительные входы', triggers: ['loginFailures'] });
    expect(foreign.status).toBe(201);
    const path = `/notification-rules/${foreign.body.id}`;

    // Переписать на свои события нельзя: прежние триггеры правила тоже его.
    const rewrite = await editor.put<ErrorResponse>(path, {
      name: 'Подозрительные входы',
      triggers: ['emergency'],
      recipientIds: [directorId],
    });
    expect(rewrite.status).toBe(403);
    expect(rewrite.body.code).toBe('notificationRule.triggerForbidden');
    expect(rewrite.body.params).toMatchObject({ trigger: 'loginFailures' });

    expect((await editor.put<ErrorResponse>(`${path}/enabled`, { enabled: false })).status).toBe(403);
    expect((await editor.delete<ErrorResponse>(path)).status).toBe(403);

    const unchanged = await admin.get<NotificationRuleItem>(path);
    expect(unchanged.body).toMatchObject({ enabled: true, triggers: ['loginFailures'] });

    // Своё событие — можно.
    expect((await create(editor, { name: 'Свои события', triggers: ['emergency'] })).status).toBe(201);
  });

  it('смешанные scope — 400', async () => {
    const res = await create(admin, { name: 'Смесь', triggers: ['arrival', 'doorAlarm'] });
    expect(res.status).toBe(400);
    expect(res.body.fieldErrors?.triggers).toBeDefined();
  });

  it('кадр с doorAlarm — 400', async () => {
    const res = await create(admin, { name: 'Взлом с кадром', triggers: ['doorAlarm'], attachPhoto: true });
    expect(res.status).toBe(400);
    expect(res.body.fieldErrors?.attachPhoto).toBeDefined();
  });

  it('удаление получателя убирает его из правил', async () => {
    const leaving = await recipient('Уходящий');
    const created = await create(admin, { name: 'С уходящим', recipientIds: [directorId, leaving] });

    expect((await admin.delete(`/notification-recipients/${leaving}`)).status).toBe(204);

    const read = await admin.get<NotificationRuleItem>(`/notification-rules/${created.body.id}`);
    expect(read.body.recipients.map((item) => item.id)).toEqual([directorId]);
  });

  it('удаление расписания из правила — отказ со списком правил', async () => {
    const schedule = await e2e.prisma.schedule.create({ data: { name: 'Ночь' } });
    const first = await create(admin, { name: 'Ночной приход', activeScheduleId: schedule.id });
    await create(admin, { name: 'Ночной уход', triggers: ['departure'], activeScheduleId: schedule.id });

    const refused = await admin.delete<ErrorResponse>(`/schedules/${schedule.id}`);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('schedule.inUseByRules');
    expect(refused.body.message).toContain('Ночной приход, Ночной уход');
    expect(refused.body.params).toMatchObject({ scheduleId: schedule.id, notificationRuleId: first.body.id });

    // Рядом с группами доступа — оба списка.
    const group = await e2e.prisma.accessGroup.create({ data: { name: 'Ночная смена', slot: 43 } });
    await e2e.prisma.accessGroupZone.create({
      data: { accessGroupId: group.id, territoryId, scheduleId: schedule.id, allDoors: true },
    });
    const both = await admin.delete<ErrorResponse>(`/schedules/${schedule.id}`);
    expect(both.status).toBe(409);
    expect(both.body.code).toBe('schedule.inUseByGroupsAndRules');
    expect(both.body.message).toContain('Ночная смена');
    expect(both.body.message).toContain('Ночной приход, Ночной уход');
    expect(await e2e.prisma.schedule.count({ where: { id: schedule.id } })).toBe(1);
  });

  it('аудит', async () => {
    const created = await create(admin, { name: 'Аудит правила' });
    const id = created.body.id;
    await admin.put(`/notification-rules/${id}`, {
      name: 'Аудит правила 2',
      triggers: ['arrival'],
      recipientIds: [directorId],
    });
    await admin.put(`/notification-rules/${id}/enabled`, { enabled: false });
    // Повтор того же состояния — без строки журнала.
    await admin.put(`/notification-rules/${id}/enabled`, { enabled: false });
    expect((await admin.delete(`/notification-rules/${id}`)).status).toBe(204);
    expect((await admin.get(`/notification-rules/${id}`)).status).toBe(404);

    const events = await e2e.prisma.event.findMany({
      where: { entityType: 'notificationRule', entityId: id },
      orderBy: { id: 'asc' },
      select: { type: true, summary: true, actorUserId: true },
    });
    expect(events.map((event) => [event.type, event.summary])).toEqual([
      ['notificationRule.created', 'Добавлено правило рассылки «Аудит правила»'],
      ['notificationRule.updated', 'Изменено правило рассылки «Аудит правила 2»'],
      ['notificationRule.toggled', 'Правило рассылки «Аудит правила 2» выключено'],
      ['notificationRule.deleted', 'Удалено правило рассылки «Аудит правила 2»'],
    ]);
    expect(events.every((event) => event.actorUserId !== null)).toBe(true);
  });

  it('тест правила — сообщения ушли в фейковый Telegram, у каждого — пометка', async () => {
    expect((await admin.put('/telegram/bot', { token: TOKEN, enabled: true })).status).toBe(200);
    const chats = [9101, 9102];
    const recipients = await Promise.all(
      chats.map(async (chatId, index) =>
        (
          await e2e.prisma.notificationRecipient.create({
            data: {
              name: `Тест ${index + 1}`,
              channel: 'telegram',
              status: 'active',
              telegramKind: 'private',
              chatId: BigInt(chatId),
            },
          })
        ).id,
      ),
    );
    const created = await create(admin, {
      name: 'Приходы на склад',
      triggers: ['arrival', 'passage'],
      deviceIds: [deviceId],
      recipientIds: recipients,
    });
    expect(created.status).toBe(201);

    const viewer = await e2e.operator(['notifications.view']);
    expect((await viewer.post(`/notification-rules/${created.body.id}/test`)).status).toBe(403);
    expect((await admin.post('/notification-rules/00000000-0000-4000-8000-000000000999/test')).status).toBe(404);

    expect((await admin.post(`/notification-rules/${created.body.id}/test`)).status).toBe(202);
    const toChats = () => telegram.sent.filter((sent) => chats.map(String).includes(sent.chatId));
    await until(() => toChats().length === chats.length, 5_000);

    for (const message of toChats()) {
      // Пример первого триггера правила на его первой двери — с пометкой «Тест» и именем правила.
      expect(message.text).toContain('🟢 <b>Тест · Иванов Иван Иванович пришёл</b>');
      expect(message.text).toContain('Главный вход · Снаружи → Офис');
      expect(message.text).toContain('Пример сообщения правила «Приходы на склад»');
    }
    // Тест не меняет правило и не пишет в журнал.
    const events = await e2e.prisma.event.count({ where: { entityType: 'notificationRule', entityId: created.body.id } });
    expect(events).toBe(1);
  });
});
