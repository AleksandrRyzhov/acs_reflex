import { describe, expect, it } from 'bun:test';
import type { NotificationContent } from '@reflex/shared';
import { emailHtml, renderEmail } from './mail-render';

const TZ = 'Europe/Moscow';

function content(overrides: Partial<NotificationContent> = {}): NotificationContent {
  return {
    icon: '🚨',
    title: 'Взлом двери',
    lines: ['Главный вход', '14:02, 13 октября'],
    at: '2026-10-13T11:02:00.000Z',
    late: false,
    priority: 'alarm',
    trigger: 'doorAlarm',
    ...overrides,
  };
}

// «Снимок» письма (шаг 170, п. 3): ключевые строки и экранирование, а не HTML целиком.
describe('renderEmail', () => {
  it('событие: тема — значок и заголовок, текст и HTML с подвалом', () => {
    const mail = renderEmail(content(), { timeZone: TZ, report: false, photo: false });
    expect(mail.subject).toBe('🚨 Взлом двери');
    expect(mail.text).toContain('Главный вход\n14:02, 13 октября');
    expect(mail.text).toContain('Автоматическое письмо СКУД «Рефлекс». Изменить рассылку может администратор системы.');
    expect(mail.html).toContain('max-width:600px');
    expect(mail.html).toContain('prefers-color-scheme: dark');
    // Единственный <style> — в <head>; ни скриптов, ни внешних картинок.
    expect(mail.html.match(/<style>/g)).toHaveLength(1);
    expect(mail.html).not.toMatch(/<script|src="https?:/i);
    expect(mail.html).not.toContain('cid:frame');
  });

  it('экранирует каждую подстановку в HTML', () => {
    const mail = renderEmail(content({ title: '<script>alert("x")</script> & \'Ко\'', lines: ['<b>дверь</b>'] }), {
      timeZone: TZ,
      report: false,
      photo: false,
    });
    expect(mail.html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;Ко&#39;');
    expect(mail.html).toContain('&lt;b&gt;дверь&lt;/b&gt;');
    expect(mail.html).not.toContain('<script>');
    expect(emailHtml`<p>${'<i>'}</p>`.html).toBe('<p>&lt;i&gt;</p>');
  });

  it('кадр — <img src="cid:frame">, опоздание — строкой', () => {
    const mail = renderEmail(content({ late: true }), { timeZone: TZ, report: false, photo: true });
    expect(mail.html).toContain('<img src="cid:frame"');
    expect(mail.text).toContain('⏱ с опозданием');
    expect(mail.text).toContain('Кадр с камеры терминала — во вложении.');
  });

  it('пометка «доставлено с задержкой»', () => {
    expect(renderEmail(content(), { timeZone: TZ, report: false, photo: false }).text).not.toContain('задержкой');
    const mail = renderEmail(content({ late: true }), {
      timeZone: TZ,
      report: true,
      photo: false,
      document: { name: 'Отчёт.pdf' },
      delayed: true,
    });
    // Над подвалом: после вложения и «с опозданием».
    const footer = 'Автоматическое письмо СКУД «Рефлекс». Изменить рассылку может администратор системы.';
    expect(mail.text).toContain(`Документ во вложении: Отчёт.pdf\n\n⏱ доставлено с задержкой\n\n—\n${footer}`);
    expect(mail.text.indexOf('⏱ с опозданием')).toBeLessThan(mail.text.indexOf('⏱ доставлено с задержкой'));
    expect(mail.html.indexOf('Отчёт.pdf')).toBeLessThan(mail.html.indexOf('⏱ доставлено с задержкой'));
    expect(mail.html.indexOf('⏱ доставлено с задержкой')).toBeLessThan(mail.html.lastIndexOf(footer));
  });

  it('отчёт: тема с датой, PDF во вложении и номер для проверки', () => {
    const mail = renderEmail(content({ icon: '📊', title: 'Не пришли сегодня', lines: ['Не пришли: 3'], trigger: null }), {
      timeZone: TZ,
      report: true,
      photo: false,
      document: {
        name: 'Не пришли сегодня — 13.10.2026.pdf',
        verification: { number: 'ABCD-EFGH-JKLM', url: 'https://skud.example/verify/ABCDEFGHJKLM' },
      },
    });
    expect(mail.subject).toBe('Отчёт «Не пришли сегодня» — 13.10.2026');
    expect(mail.text).toContain('Документ во вложении: Не пришли сегодня — 13.10.2026.pdf');
    expect(mail.text).toContain('Проверить подлинность: ABCD-EFGH-JKLM');
    expect(mail.text).toContain('Адрес проверки: https://skud.example/verify/ABCDEFGHJKLM');
  });

  it('письмо с кодом: код в теме и крупно, причина письма', () => {
    const mail = renderEmail(
      content({ icon: '', title: 'Код подтверждения адреса', lines: ['Администратор…', 'Код действует 30 минут.'], trigger: null }),
      { timeZone: TZ, report: false, photo: false, layout: { kind: 'code', code: '012345' } },
    );
    expect(mail.subject).toBe('Код подтверждения: 012 345');
    expect(mail.html).toContain('font-size:34px');
    expect(mail.html).toContain('012 345');
    expect(mail.text).toContain('\n012 345\n');
  });

  it('сводка: таблица строк и «и ещё N»', () => {
    const mail = renderEmail(content({ icon: '', title: 'Рефлекс: 23 события, 14:00–14:05', trigger: null }), {
      timeZone: TZ,
      report: false,
      photo: false,
      layout: {
        kind: 'digest',
        ruleName: 'Все проходы',
        count: 23,
        from: '14:00',
        to: '14:05',
        rows: [
          { time: '14:00', icon: '🔹', event: 'Иванов Иван прошёл', door: 'Проходная', direction: 'Снаружи → Офис', photo: true },
          { time: '14:05', icon: '⛔', event: 'Петров Пётр: отказ в доступе', door: 'Склад', direction: null, photo: false },
        ],
      },
    });
    expect(mail.subject).toBe('Рефлекс: 23 события, 14:00–14:05');
    expect(mail.html).toContain('Направление');
    expect(mail.html).toContain('Снаружи → Офис');
    expect(mail.html).toContain('есть кадр в журнале');
    expect(mail.text).toContain('и ещё 21');
    expect(mail.text).toContain('Правило «Все проходы»');
    expect(mail.html).not.toContain('cid:');
  });
});
