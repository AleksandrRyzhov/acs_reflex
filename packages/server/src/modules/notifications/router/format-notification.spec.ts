import { describe, expect, it } from 'bun:test';
import type { EventKind } from '@reflex/shared';
import type { CommittedTerminalRow } from '../../../common/events/domain-events.map';
import { renderTelegram } from '../telegram/html';
import {
  formatBurstLine,
  formatEventTime,
  formatNotification,
  formatRangeTime,
  hhmm,
  hhmmss,
  type NotificationEvent,
  type TerminalTrigger,
} from './format-notification';

const TZ = 'Europe/Moscow';
// 08:57:10 13 октября по Москве: время события — с секундами.
const AT = new Date('2026-10-13T05:57:10Z');
const NOW = new Date(AT.getTime() + 5_000);
const OPTIONS = { now: NOW, timeZone: TZ, lateAfterMs: 2 * 60_000 };
const CARD = '0012345678';

function row(kind: EventKind, extra: Partial<CommittedTerminalRow> = {}): CommittedTerminalRow {
  return {
    occurredAt: AT,
    serialNo: 101n,
    kind,
    personaId: '00000000-0000-4000-8000-000000000001',
    departmentId: null,
    fromTerritoryId: null,
    toTerritoryId: null,
    cardNo: CARD,
    deviceUserName: null,
    receivedAt: AT,
    photoKey: { deviceId: 'd', serialNo: 101n, deviceTime: AT },
    ...extra,
  };
}

const ivan = { lastName: 'Иванов', firstName: 'Иван', middleName: 'Иванович', gender: 'male' as const };
const maria = { lastName: 'Петрова', firstName: 'Мария', middleName: null, gender: 'female' as const };

function event(trigger: TerminalTrigger, base: CommittedTerminalRow, extra: Partial<NotificationEvent> = {}): NotificationEvent {
  return { trigger, row: base, deviceName: 'Главный вход', persona: ivan, fromName: null, toName: null, ...extra };
}

const inward = row('passage.face', { toTerritoryId: 1 });

describe('formatNotification', () => {
  it('приход: значок, ФИО и глагол по полу, дверь с направлением, время по поясу сервера', () => {
    const content = formatNotification(event('arrival', inward, { toName: 'Офис' }), OPTIONS);
    expect(content).toEqual({
      icon: '🟢',
      title: 'Иванов Иван Иванович пришёл',
      lines: ['Главный вход · Снаружи → Офис', '08:57:10, 13 октября'],
      at: AT.toISOString(),
      late: false,
      priority: 'normal',
      trigger: 'arrival',
    });
    expect(formatNotification(event('arrival', inward, { persona: maria, toName: 'Офис' }), OPTIONS).title).toBe(
      'Петрова Мария пришла',
    );
  });

  it('уход', () => {
    const content = formatNotification(event('departure', row('passage.face', { fromTerritoryId: 1 }), { fromName: 'Офис' }), OPTIONS);
    expect(content.icon).toBe('⚪');
    expect(content.title).toBe('Иванов Иван Иванович ушёл');
    expect(content.lines[0]).toBe('Главный вход · Офис → Снаружи');
    expect(formatNotification(event('departure', row('passage.face'), { persona: maria }), OPTIONS).title).toBe('Петрова Мария ушла');
  });

  it('проход без направления — только дверь', () => {
    const content = formatNotification(event('passage', row('passage.face')), OPTIONS);
    expect(content.icon).toBe('🔹');
    expect(content.title).toBe('Иванов Иван Иванович прошёл');
    expect(content.lines).toEqual(['Главный вход', '08:57:10, 13 октября']);
    expect(formatNotification(event('passage', row('passage.face'), { persona: maria }), OPTIONS).title).toBe('Петрова Мария прошла');
  });

  it('отказ: ФИО и причина из каталога', () => {
    const content = formatNotification(event('denied', row('denied.outsideSchedule')), OPTIONS);
    expect(content.icon).toBe('⛔');
    expect(content.title).toBe('Иванов Иван Иванович: отказ в доступе');
    expect(content.lines).toEqual(['Главный вход', 'Отказ: вне расписания', '08:57:10, 13 октября']);
    expect(content.priority).toBe('normal');
  });

  it('неизвестный: карта, лицо или имя с терминала — тревога', () => {
    const card = formatNotification(event('unknownPerson', row('denied.cardUnknown', { personaId: null }), { persona: null }), OPTIONS);
    expect(card.icon).toBe('❓');
    expect(card.title).toBe('Неизвестная карта');
    expect(card.priority).toBe('alarm');
    const face = formatNotification(event('unknownPerson', row('denied.faceUnknown', { personaId: null }), { persona: null }), OPTIONS);
    expect(face.title).toBe('Неизвестное лицо');
    const named = formatNotification(
      event('unknownPerson', row('passage.face', { personaId: null, deviceUserName: 'Гость 901' }), { persona: null }),
      OPTIONS,
    );
    expect(named.title).toBe('Гость 901 — нет в системе');
  });

  it('тревога двери и вскрытие терминала — название из каталога, тревога', () => {
    const door = formatNotification(event('doorAlarm', row('door.forcedOpen', { personaId: null }), { persona: null }), OPTIONS);
    expect(door.icon).toBe('🚨');
    expect(door.lines).toEqual(['Главный вход', '08:57:10, 13 октября']);
    expect(door.priority).toBe('alarm');
    const tamper = formatNotification(event('deviceTamper', row('alarm.caseTampered', { personaId: null }), { persona: null }), OPTIONS);
    expect(tamper.icon).toBe('🛠');
    expect(tamper.title).toBe('Вскрытие: сработал датчик');
    expect(tamper.priority).toBe('alarm');
  });

  it('ФИО — простой текст: экранирует транспорт, разметка в имени не срабатывает', () => {
    const persona = { lastName: '<b>Иванов</b>', firstName: 'Иван&Co', middleName: null, gender: 'male' as const };
    const content = formatNotification(event('passage', row('passage.face'), { persona }), OPTIONS);
    expect(content.title).toBe('<b>Иванов</b> Иван&Co прошёл');
    const html = renderTelegram(content).html;
    expect(html).toContain('&lt;b&gt;Иванов&lt;/b&gt; Иван&amp;Co прошёл');
    expect(html).not.toContain('<b>Иванов</b>');
  });

  it('старше 2 мин к моменту обработки — «с опозданием»', () => {
    expect(formatNotification(event('passage', row('passage.face')), { ...OPTIONS, now: new Date(AT.getTime() + 120_000) }).late).toBe(
      false,
    );
    const late = formatNotification(event('passage', row('passage.face')), { ...OPTIONS, now: new Date(AT.getTime() + 121_000) });
    expect(late.late).toBe(true);
    expect(renderTelegram(late).html).toContain('с опозданием');
  });

  it('номера карты нет ни у одного триггера', () => {
    const triggers: TerminalTrigger[] = ['arrival', 'departure', 'passage', 'denied', 'unknownPerson', 'doorAlarm', 'deviceTamper'];
    for (const trigger of triggers) {
      const content = formatNotification(event(trigger, row('denied.cardUnknown', { toTerritoryId: 1 }), { toName: 'Офис' }), OPTIONS);
      expect(JSON.stringify(content)).not.toContain(CARD);
      expect(formatBurstLine(event(trigger, row('denied.cardUnknown')), TZ)).not.toContain(CARD);
    }
  });
});

describe('formatBurstLine', () => {
  it('проход — время, короткое ФИО и куда; отказ — значок и дверь', () => {
    expect(formatBurstLine(event('arrival', inward, { toName: 'Офис' }), TZ)).toBe('08:57:10 Иванов И. И. → Офис');
    expect(formatBurstLine(event('denied', row('denied.noPermission')), TZ)).toBe('08:57:10 ⛔ Иванов И. И. · Главный вход');
  });
});

describe('время сообщения', () => {
  it('момент события — с секундами, граница сводки — без', () => {
    expect(formatEventTime(AT, TZ)).toBe('08:57:10, 13 октября');
    expect(hhmmss(AT, TZ)).toBe('08:57:10');
    expect(formatRangeTime(AT, TZ)).toBe('08:57, 13 октября');
    expect(hhmm(AT, TZ)).toBe('08:57');
  });
});
