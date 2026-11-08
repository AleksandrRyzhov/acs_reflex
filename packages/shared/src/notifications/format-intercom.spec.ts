import { describe, expect, it } from 'bun:test';
import { formatNotificationPreview, intercomAnsweredText, intercomCallText, intercomMissedText } from './format';

const AT = new Date('2026-11-08T11:30:05Z');
const CALL = { number: '5', numberName: 'Начальник производства', deviceName: 'Вход в цех', at: AT, timeZone: 'UTC' };

describe('Тексты вызовов домофона (шаг 180)', () => {
  it('вызов: номер, название, терминал и время', () => {
    expect(intercomCallText(CALL)).toEqual({
      icon: '🔔',
      title: 'Вызов на 5 «Начальник производства» с «Вход в цех»',
      lines: ['11:30:05, 8 ноября'],
    });
  });

  it('у «Центра» без номера — только терминал', () => {
    expect(intercomCallText({ ...CALL, number: '', numberName: '' }).title).toBe('Вызов с «Вход в цех»');
    expect(intercomMissedText({ ...CALL, number: '', numberName: '', ringSeconds: 3 }).title).toBe('Пропущенный вызов с «Вход в цех»');
  });

  it('пропущенный: длительность звонка', () => {
    expect(intercomMissedText({ ...CALL, ringSeconds: 30 })).toEqual({
      icon: '📵',
      title: 'Пропущенный вызов на 5 «Начальник производства» с «Вход в цех»',
      lines: ['Звонил 30 с', '11:30:05, 8 ноября'],
    });
  });

  it('пропущенный меньше секунды — без длительности', () => {
    expect(intercomMissedText({ ...CALL, ringSeconds: 0 }).lines).toEqual(['11:30:05, 8 ноября']);
  });

  it('ответ — «Ответил(а)» и о каком вызове речь', () => {
    expect(intercomAnsweredText({ ...CALL, byName: 'Петрова А. А.' })).toEqual({
      icon: '✅',
      title: 'Ответил(а) Петрова А. А.',
      lines: ['Вызов на 5 «Начальник производства» с «Вход в цех»', '11:30:05, 8 ноября'],
    });
  });

  it('предпросмотр обоих триггеров — с дверью правила', () => {
    const options = { deviceName: 'Склад', at: AT, timeZone: 'UTC' };
    expect(formatNotificationPreview('intercomCall', options).title).toBe('Вызов на 5 «Начальник производства» с «Склад»');
    expect(formatNotificationPreview('intercomMissed', options).lines[0]).toBe('Звонил 60 с');
  });
});
