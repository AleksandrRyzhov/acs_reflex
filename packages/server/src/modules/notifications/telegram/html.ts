import { NOTIFICATION_MESSAGES, type NotificationContent } from '@reflex/shared';

/**
 * Готовый HTML для `parse_mode: HTML` Telegram (шаг 162): каждая подстановка в
 * нём экранирована. Тип брендирован `#private`-полем (TypeScript сравнивает такие
 * классы по имени, а не по форме) — строку с неэкранированным именем в
 * `TelegramClient.send*` передать нельзя, это ошибка компиляции. Получить его
 * можно только из `tgHtml` и функций этого модуля.
 */
export class TelegramHtml {
  readonly #brand = true;

  private constructor(readonly html: string) {}

  /** Только для этого модуля: разметка, о которой известно, что она безопасна. */
  static trusted(html: string): TelegramHtml {
    return new TelegramHtml(html);
  }

  get length(): number {
    return this.html.length;
  }

  toString(): string {
    return this.html;
  }

  /** Чтобы `#brand` не считался неиспользуемым — он нужен только типу. */
  protected get branded(): boolean {
    return this.#brand;
  }
}

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };

/** Экранирует `&`, `<`, `>`, `"` — всё, что Telegram-HTML разбирает как разметку. */
export function escapeTelegramHtml(text: string): string {
  return text.replace(/[&<>"]/g, (char) => ESCAPES[char]!);
}

/**
 * Шаблонная функция: ``tgHtml`<b>${fio}</b> · ${door}` `` экранирует каждую
 * подстановку, разметка самого шаблона остаётся. Подстановка, которая уже
 * `TelegramHtml`, вставляется как есть — без повторного экранирования.
 */
export function tgHtml(
  strings: TemplateStringsArray,
  ...values: readonly (string | number | TelegramHtml)[]
): TelegramHtml {
  let html = strings[0] ?? '';
  values.forEach((value, index) => {
    html += value instanceof TelegramHtml ? value.html : escapeTelegramHtml(String(value));
    html += strings[index + 1] ?? '';
  });
  return TelegramHtml.trusted(html);
}

/** Склеивает готовые фрагменты переводом строки. */
export function joinTelegramLines(parts: readonly TelegramHtml[]): TelegramHtml {
  return TelegramHtml.trusted(parts.map((part) => part.html).join('\n'));
}

/** Готовый HTML по строкам: деление длинного текста идёт по ним, и тег никогда не режется пополам. */
export function telegramLines(html: TelegramHtml): TelegramHtml[] {
  return html.html.split('\n').map((line) => TelegramHtml.trusted(line));
}

/**
 * Сообщение очереди в Telegram-HTML: значок и **жирный** заголовок первой
 * строкой, строки ниже, «⏱ с опозданием» при `late`, «⏱ доставлено с
 * задержкой» при `delayed` (шаг 186).
 */
export function renderTelegram(content: NotificationContent, options: TelegramRenderOptions = {}): TelegramHtml {
  return joinTelegramLines([telegramHeadline(content), ...telegramBody(content, options)]);
}

export interface TelegramRenderOptions {
  /** Ушло позже 5 минут после постановки (`DELAYED_AFTER_MS`). */
  readonly delayed?: boolean;
}

/** Первая строка: значок и жирный заголовок. */
export function telegramHeadline(content: NotificationContent): TelegramHtml {
  return content.icon ? tgHtml`${content.icon} <b>${content.title}</b>` : tgHtml`<b>${content.title}</b>`;
}

/** Строки под заголовком; «⏱ с опозданием», затем «⏱ доставлено с задержкой» — последними. */
export function telegramBody(content: NotificationContent, options: TelegramRenderOptions = {}): TelegramHtml[] {
  const lines = content.lines.map((line) => tgHtml`${line}`);
  if (content.late) lines.push(tgHtml`⏱ ${NOTIFICATION_MESSAGES.late}`);
  if (options.delayed) lines.push(tgHtml`⏱ ${NOTIFICATION_MESSAGES.delayed}`);
  return lines;
}

/**
 * Простой текст из Telegram-HTML — повтор без разметки, если Telegram её не
 * разобрал («can't parse entities»): теги вырезаются, сущности раскрываются.
 */
export function stripTelegramHtml(html: TelegramHtml): string {
  return html.html
    .replace(/<[^>]*>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
}
