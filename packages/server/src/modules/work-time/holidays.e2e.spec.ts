import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import type { AddFixedHolidaysResult, ErrorResponse, HolidayItem } from '@reflex/shared';
import { createE2eApp, type E2eApp, type E2eClient } from '../../testing/e2e-app';

/** Производственный календарь — `/holidays` (шаг 149, ADR-0031, п. 3). */
describe('Праздники — /holidays (e2e)', () => {
  let e2e: E2eApp;
  let manager: E2eClient;

  beforeAll(async () => {
    e2e = await createE2eApp('holidays');
    manager = await e2e.operator(['workTime.manage']);
  });

  afterAll(async () => {
    await e2e?.close();
  });

  it('права', async () => {
    const viewer = await e2e.operator(['workTime.view']);
    const nobody = await e2e.operator([]);
    await manager.put('/holidays/2030-05-01', { kind: 'holiday', name: 'Праздник Весны и Труда' });

    const listed = await viewer.get<HolidayItem[]>('/holidays', { year: '2030' });
    expect(listed.status).toBe(200);
    expect(listed.body.map((holiday) => holiday.date)).toEqual(['2030-05-01']);
    expect((await nobody.get<ErrorResponse>('/holidays', { year: '2030' })).status).toBe(403);

    const denied = [
      await viewer.put<ErrorResponse>('/holidays/2030-05-02', { kind: 'holiday', name: 'Чужой' }),
      await viewer.delete<ErrorResponse>('/holidays/2030-05-01'),
      await viewer.post<ErrorResponse>('/holidays/fixed', { year: 2030 }),
    ];
    for (const response of denied) {
      expect(response.status).toBe(403);
      expect(response.body.code).toBe('permission.denied');
    }

    // Год вне 2000–2100 — 400.
    expect((await viewer.get<ErrorResponse>('/holidays', { year: '1999' })).status).toBe(400);
    expect((await viewer.get<ErrorResponse>('/holidays', { year: '2101' })).status).toBe(400);
  });

  it('PUT вставляет и заменяет', async () => {
    const inserted = await manager.put<HolidayItem>('/holidays/2031-11-01', {
      kind: 'workday',
      name: '  Перенос с 3 ноября  ',
      replacesWeekday: 1,
    });
    expect(inserted.status).toBe(200);
    expect(inserted.body).toEqual({ date: '2031-11-01', kind: 'workday', replacesWeekday: 1, name: 'Перенос с 3 ноября' });

    // Замена той же даты: вид сменился — день недели переноса обнуляется, а не отвергается.
    const replaced = await manager.put<HolidayItem>('/holidays/2031-11-01', {
      kind: 'short',
      name: 'Предпраздничный',
      replacesWeekday: 1,
    });
    expect(replaced.body).toEqual({ date: '2031-11-01', kind: 'short', replacesWeekday: null, name: 'Предпраздничный' });

    const year = await manager.get<HolidayItem[]>('/holidays', { year: '2031' });
    expect(year.body).toEqual([replaced.body]);

    // Журнал: вставка и замена — две записи с датой в entityId.
    const audit = await e2e.prisma.event.findMany({
      where: { type: 'holiday.saved', entityId: '2031-11-01' },
      orderBy: { occurredAt: 'asc' },
    });
    expect(audit.map((event) => event.summary)).toEqual([
      'Календарь: 01.11.2031 — рабочий перенос «Перенос с 3 ноября»',
      'Календарь: 01.11.2031 — сокращённый день «Предпраздничный»',
    ]);

    // Повтор без изменений — без новой записи в журнале.
    await manager.put('/holidays/2031-11-01', { kind: 'short', name: 'Предпраздничный' });
    expect(await e2e.prisma.event.count({ where: { type: 'holiday.saved', entityId: '2031-11-01' } })).toBe(2);

    expect((await manager.delete('/holidays/2031-11-01')).status).toBe(204);
    expect((await manager.get<HolidayItem[]>('/holidays', { year: '2031' })).body).toEqual([]);
    expect((await manager.delete<ErrorResponse>('/holidays/2031-11-01')).status).toBe(404);
    expect(await e2e.prisma.event.count({ where: { type: 'holiday.deleted', entityId: '2031-11-01' } })).toBe(1);
  });

  it('fixed добавляет только недостающие и возвращает число', async () => {
    // Оператор уже внёс 1 мая по-своему — кнопка его не трогает.
    await manager.put('/holidays/2032-05-01', { kind: 'short', name: 'Своё' });

    const first = await manager.post<AddFixedHolidaysResult>('/holidays/fixed', { year: 2032 });
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ added: 13 });

    const year = await manager.get<HolidayItem[]>('/holidays', { year: '2032' });
    expect(year.body).toHaveLength(14);
    expect(year.body.find((holiday) => holiday.date === '2032-05-01')).toEqual({
      date: '2032-05-01',
      kind: 'short',
      replacesWeekday: null,
      name: 'Своё',
    });
    expect(year.body.find((holiday) => holiday.date === '2032-06-12')).toEqual({
      date: '2032-06-12',
      kind: 'holiday',
      replacesWeekday: null,
      name: 'День России',
    });

    const again = await manager.post<AddFixedHolidaysResult>('/holidays/fixed', { year: 2032 });
    expect(again.body).toEqual({ added: 0 });

    // Одна запись в журнале — на добавление; повтор без добавленных дат не пишется.
    const audit = await e2e.prisma.event.findMany({ where: { type: 'holiday.fixedAdded' } });
    expect(audit.map((event) => event.summary)).toEqual(['Календарь 2032 года: добавлено фиксированных праздников — 13']);
    expect(audit[0]!.affectedCount).toBe(13);
  });

  it('workday без replacesWeekday — 400', async () => {
    const response = await manager.put<ErrorResponse>('/holidays/2033-11-05', { kind: 'workday', name: 'Перенос' });

    expect(response.status).toBe(400);
    expect(response.body.code).toBe('common.validation');
    expect(response.body.fieldErrors?.replacesWeekday).toBeDefined();
    expect((await manager.get<HolidayItem[]>('/holidays', { year: '2033' })).body).toEqual([]);

    // День недели вне 1..7 — тоже 400.
    const outOfRange = await manager.put<ErrorResponse>('/holidays/2033-11-05', {
      kind: 'workday',
      name: 'Перенос',
      replacesWeekday: 8,
    });
    expect(outOfRange.status).toBe(400);
  });
});
