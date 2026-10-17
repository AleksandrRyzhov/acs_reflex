import { describe, expect, it } from 'bun:test';
import type { NotificationContent } from '@reflex/shared';
import { renderTelegram, stripTelegramHtml, tgHtml } from './html';

const CONTENT: NotificationContent = {
  icon: '🟢',
  title: 'Иванов Иван Иванович пришёл',
  lines: ['Главный вход · Снаружи → Офис', '08:57, 13 октября'],
  at: '2026-10-13T05:57:00.000Z',
  late: false,
  priority: 'normal',
  trigger: 'passage',
};

describe('Telegram-HTML', () => {
  it('ФИО <script>&" экранировано', () => {
    const fio = '<script>&"';
    expect(tgHtml`<b>${fio}</b> · ${'Дверь <1>'}`.html).toBe('<b>&lt;script&gt;&amp;&quot;</b> · Дверь &lt;1&gt;');
  });

  it('вложенный TelegramHtml не экранируется дважды', () => {
    const name = tgHtml`<b>${'Петров & сыновья'}</b>`;
    const outer = tgHtml`${'🚨'} ${name} — ${'<дверь>'}`;
    expect(outer.html).toBe('🚨 <b>Петров &amp; сыновья</b> — &lt;дверь&gt;');
  });

  it('renderTelegram', () => {
    expect(renderTelegram(CONTENT).html).toBe(
      '🟢 <b>Иванов Иван Иванович пришёл</b>\nГлавный вход · Снаружи → Офис\n08:57, 13 октября',
    );
    // Подстановки экранируются, «с опозданием» — последней строкой, без значка — без пробела.
    const late = renderTelegram({ ...CONTENT, icon: '', title: 'A<b>', lines: ['x & y'], late: true });
    expect(late.html).toBe('<b>A&lt;b&gt;</b>\nx &amp; y\n⏱ с опозданием');
    expect(stripTelegramHtml(late)).toBe('A<b>\nx & y\n⏱ с опозданием');
  });

  it('пометка «доставлено с задержкой»', () => {
    expect(renderTelegram(CONTENT, { delayed: false }).html).not.toContain('задержкой');
    // Последней строкой — после «с опозданием».
    const delayed = renderTelegram({ ...CONTENT, late: true }, { delayed: true });
    expect(delayed.html.split('\n').slice(-2)).toEqual(['⏱ с опозданием', '⏱ доставлено с задержкой']);
  });
});
