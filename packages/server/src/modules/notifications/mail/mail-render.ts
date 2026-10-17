import { NOTIFICATION_MESSAGES, type NotificationContent } from '@reflex/shared';
import type { MailLayout, OutgoingDocument } from '../delivery/delivery-types';

const M = NOTIFICATION_MESSAGES.mail;

/** Id вложения-кадра: `<img src="cid:frame">`. */
export const MAIL_FRAME_CID = 'frame';

/**
 * Готовый HTML письма (шаг 170): каждая подстановка в нём экранирована — по
 * образцу `TelegramHtml` (шаг 162). Тип брендирован `#private`-полем: строку с
 * неэкранированным ФИО вместо него передать нельзя, это ошибка компиляции.
 */
export class EmailHtml {
  readonly #brand = true;

  private constructor(readonly html: string) {}

  /** Только для этого модуля: разметка, о которой известно, что она безопасна. */
  static trusted(html: string): EmailHtml {
    return new EmailHtml(html);
  }

  toString(): string {
    return this.html;
  }

  /** Чтобы `#brand` не считался неиспользуемым — он нужен только типу. */
  protected get branded(): boolean {
    return this.#brand;
  }
}

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeEmailHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ESCAPES[char]!);
}

/**
 * Шаблонная функция: ``emailHtml`<b>${fio}</b>` `` экранирует каждую
 * подстановку; подстановка, которая уже `EmailHtml` (или их список), — как есть.
 */
export function emailHtml(
  strings: TemplateStringsArray,
  ...values: readonly (string | number | EmailHtml | readonly EmailHtml[])[]
): EmailHtml {
  let html = strings[0] ?? '';
  values.forEach((value, index) => {
    if (value instanceof EmailHtml) html += value.html;
    else if (Array.isArray(value)) html += (value as readonly EmailHtml[]).map((part) => part.html).join('');
    else html += escapeEmailHtml(String(value));
    html += strings[index + 1] ?? '';
  });
  return EmailHtml.trusted(html);
}

export interface RenderEmailExtras {
  /** Пояс дат в теме отчёта. */
  readonly timeZone: string;
  /** Письмо отчёта по расписанию: тема «Отчёт «…» — дата». */
  readonly report: boolean;
  /** Кадр приложен вложением с `cid:frame`. */
  readonly photo: boolean;
  readonly document?: Pick<OutgoingDocument, 'name' | 'verification'>;
  readonly layout?: MailLayout;
  /** Ушло позже 5 минут после постановки (`DELAYED_AFTER_MS`, шаг 186): строка над подвалом. */
  readonly delayed?: boolean;
}

export interface RenderedEmail {
  readonly subject: string;
  readonly html: string;
  readonly text: string;
}

/**
 * Сообщение очереди → письмо (ADR-0034, п. 2, 9): тема, HTML для почтовых
 * клиентов и тот же текст без разметки. HTML — таблица до 600 px со
 * встроенными стилями (в `<head>` — только тёмная тема), системные шрифты, без
 * внешних картинок, скриптов и счётчиков; кадр — вложением по `cid`.
 */
export function renderEmail(content: NotificationContent, extras: RenderEmailExtras): RenderedEmail {
  const subject = subjectOf(content, extras);
  const body = bodyOf(content, extras);
  const delayed = extras.delayed ? `⏱ ${NOTIFICATION_MESSAGES.delayed}` : null;
  const html = delayed === null ? body.html : emailHtml`${body.html}${muted(delayed)}`;
  const text = delayed === null ? body.text : [...body.text, '', delayed];
  return {
    subject,
    html: page(subject, html).html,
    text: [...text, '', '—', M.footer].join('\n'),
  };
}

function subjectOf(content: NotificationContent, extras: RenderEmailExtras): string {
  const layout = extras.layout;
  if (layout?.kind === 'code') return M.code.subject(M.code.format(layout.code));
  if (layout?.kind === 'digest') return M.digest.subject(layout.count, layout.from, layout.to);
  if (extras.report) return M.report.subject(content.title, reportDate(content.at, extras.timeZone));
  return headline(content);
}

/** «🚨 Взлом двери» — значок и заголовок; без значка — только заголовок. */
function headline(content: NotificationContent): string {
  return content.icon ? `${content.icon} ${content.title}` : content.title;
}

function reportDate(at: string, timeZone: string): string {
  return new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone }).format(new Date(at));
}

interface Body {
  readonly html: EmailHtml;
  readonly text: readonly string[];
}

function bodyOf(content: NotificationContent, extras: RenderEmailExtras): Body {
  const layout = extras.layout;
  if (layout?.kind === 'code') return codeBody(content, layout.code);
  if (layout?.kind === 'digest') return digestBody(layout);

  const lines = [...content.lines];
  if (content.late) lines.push(`⏱ ${NOTIFICATION_MESSAGES.late}`);
  const html: EmailHtml[] = [heading(headline(content)), ...lines.map(paragraph)];
  const text = [headline(content), '', ...lines];

  if (extras.photo) {
    html.push(
      emailHtml`<img src="cid:${MAIL_FRAME_CID}" alt="${M.photo}" width="552" style="display:block;width:100%;max-width:552px;height:auto;margin:16px 0 0;border-radius:6px">`,
    );
    text.push('', M.photoAttached);
  }
  const document = extras.document;
  if (document) {
    const notes = [M.report.attached(document.name)];
    if (document.verification) {
      notes.push(M.report.verify(document.verification.number));
      if (document.verification.url) notes.push(M.report.verifyAt(document.verification.url));
    }
    html.push(emailHtml`<div style="margin:16px 0 0;padding:12px 0 0;border-top:1px solid #e5e7eb" class="rx-line">${notes.map(muted)}</div>`);
    text.push('', ...notes);
  }
  return { html: emailHtml`${html}`, text };
}

/** Письмо с кодом: кто и зачем запросил, код крупно. Код — только в теме и теле письма. */
function codeBody(content: NotificationContent, code: string): Body {
  const formatted = M.code.format(code);
  const [intro = '', ...rest] = content.lines;
  return {
    html: emailHtml`${heading(content.title)}${paragraph(intro)}<p style="margin:16px 0;font-size:34px;line-height:1.2;font-weight:700;letter-spacing:6px;font-family:ui-monospace,Menlo,Consolas,monospace">${formatted}</p>${rest.map(paragraph)}`,
    text: [content.title, '', intro, '', formatted, '', ...rest],
  };
}

/** Сводка: таблица «время — событие — дверь — направление», до 200 строк и «и ещё N». */
function digestBody(layout: Extract<MailLayout, { kind: 'digest' }>): Body {
  const D = M.digest;
  const title = D.subject(layout.count, layout.from, layout.to);
  const cell = 'padding:6px 8px;border-bottom:1px solid #e5e7eb;vertical-align:top;font-size:14px';
  const head = 'padding:6px 8px;border-bottom:2px solid #d1d5db;text-align:left;font-size:12px;color:#6b7280';
  const rows = layout.rows.map(
    (row) =>
      emailHtml`<tr><td style="${cell};white-space:nowrap" class="rx-line">${row.time}</td><td style="${cell}" class="rx-line">${row.icon ? `${row.icon} ` : ''}${row.event}${row.photo ? emailHtml`<br><span style="font-size:12px;color:#6b7280" class="rx-muted">📷 ${D.photo}</span>` : ''}</td><td style="${cell}" class="rx-line">${row.door ?? ''}</td><td style="${cell}" class="rx-line">${row.direction ?? ''}</td></tr>`,
  );
  const rest = layout.count - layout.rows.length;
  const html = emailHtml`${heading(title)}${paragraph(D.rule(layout.ruleName))}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:8px 0 0"><tr><th style="${head}" class="rx-muted">${D.columns.time}</th><th style="${head}" class="rx-muted">${D.columns.event}</th><th style="${head}" class="rx-muted">${D.columns.door}</th><th style="${head}" class="rx-muted">${D.columns.direction}</th></tr>${rows}</table>${rest > 0 ? paragraph(D.more(rest)) : ''}`;
  const text = [
    title,
    D.rule(layout.ruleName),
    '',
    ...layout.rows.map((row) =>
      [row.time, `${row.icon ? `${row.icon} ` : ''}${row.event}`, row.door, row.direction, row.photo ? `📷 ${D.photo}` : null]
        .filter((part): part is string => part !== null && part !== '')
        .join(' — '),
    ),
    ...(rest > 0 ? [D.more(rest)] : []),
  ];
  return { html, text };
}

function heading(text: string): EmailHtml {
  return emailHtml`<h1 style="margin:0 0 12px;font-size:20px;line-height:1.35;font-weight:600">${text}</h1>`;
}

function paragraph(text: string): EmailHtml {
  return emailHtml`<p style="margin:0 0 8px;font-size:15px;line-height:1.5">${text}</p>`;
}

function muted(text: string): EmailHtml {
  return emailHtml`<p style="margin:0 0 4px;font-size:13px;line-height:1.5;color:#6b7280" class="rx-muted">${text}</p>`;
}

/** Каркас: фон, карточка до 600 px, подвал. Тёмная тема — единственный `<style>`, для клиентов, что его понимают. */
function page(subject: string, body: EmailHtml): EmailHtml {
  const dark = EmailHtml.trusted(
    '@media (prefers-color-scheme: dark){' +
      '.rx-bg{background:#111418 !important}' +
      '.rx-card{background:#1b1f24 !important;color:#e6e8eb !important}' +
      '.rx-muted{color:#9aa3ad !important}' +
      '.rx-line{border-color:#30363d !important}' +
      '}',
  );
  const font = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  return emailHtml`<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${subject}</title><style>${dark}</style></head><body style="margin:0;padding:0;background:#f3f4f6" class="rx-bg"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6" class="rx-bg"><tr><td align="center" style="padding:24px 12px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;color:#1f2328;border-radius:8px;font-family:${font}" class="rx-card"><tr><td style="padding:24px">${body}</td></tr><tr><td style="padding:16px 24px;border-top:1px solid #e5e7eb;font-size:12px;line-height:1.5;color:#6b7280" class="rx-muted rx-line">${M.footer}</td></tr></table></td></tr></table></body></html>`;
}
