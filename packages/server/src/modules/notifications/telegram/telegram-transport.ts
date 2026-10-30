import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { isUniqueViolation } from '../../../common/database/prisma-errors';
import { PrismaService } from '../../../database/prisma.service';
import {
  DELAYED_AFTER_MS,
  DeliveryError,
  NotificationOutbox,
  type ActiveRecipient,
  type NotificationTransport,
  type OutgoingNotification,
} from '../delivery/notification-outbox';
import { OUTBOX_CLOCK, type OutboxClock } from '../delivery/outbox-clock';
import { missedEventsButton } from '../missed/missed-events-button';
import { NotificationRecipientsRepository } from '../recipients/notification-recipients.repository';
import {
  joinTelegramLines,
  renderTelegram,
  telegramBody,
  telegramHeadline,
  telegramLines,
  TelegramHtml,
} from './html';
import { TelegramApiError } from './telegram-api-error';
import { TelegramBotService } from './telegram-bot.service';
import type { TelegramClient, TelegramSendOptions } from './telegram-client';
import type { TelegramInlineButton } from './telegram-types';

/** Темп одному чату (ADR-0032, п. 7): личный — не чаще раза в 1,1 с, группа — 20 в минуту. */
export const TELEGRAM_PRIVATE_SPACING_MS = 1_100;
export const TELEGRAM_GROUP_SPACING_MS = 3_100;
/** Сообщений в полёте одновременно. */
export const TELEGRAM_MAX_IN_FLIGHT = 4;
/** Всего — не больше 25 в секунду (у Telegram — 30): общий счётчик транспорта. */
export const TELEGRAM_GLOBAL_PER_SECOND = 25;
/** Длина текста и подписи в Telegram. */
export const TELEGRAM_TEXT_LIMIT = 4096;
export const TELEGRAM_CAPTION_LIMIT = 1024;

/** Ответ 400, по которому видно, что Telegram не разобрал HTML (ошибка нашего кода, а не данных). */
const PARSE_ERROR = /can't parse entities/i;
const CHAT_NOT_FOUND = /chat not found/i;

/**
 * Транспорт Telegram для очереди доставки (шаг 162, ADR-0032 п. 7): темп
 * чатов, общий лимит, деление длинного текста, ответы Bot API → классы ошибок.
 * Клиент — сохранённого бота, только пока он включён (`activeClient`), и
 * пересоздаётся после сохранения настроек.
 */
@Injectable()
export class TelegramTransport implements NotificationTransport, OnModuleInit {
  readonly channel = 'telegram' as const;
  readonly maxInFlight = TELEGRAM_MAX_IN_FLIGHT;
  private readonly logger = new Logger(TelegramTransport.name);
  private client: Promise<TelegramClient | null> | null = null;
  /** Моменты последних отправок — общий лимит в секунду. */
  private readonly recent: number[] = [];

  constructor(
    private readonly bot: TelegramBotService,
    private readonly prisma: PrismaService,
    private readonly recipients: NotificationRecipientsRepository,
    private readonly outbox: NotificationOutbox,
    @Inject(OUTBOX_CLOCK) private readonly clock: OutboxClock,
  ) {}

  onModuleInit(): void {
    this.outbox.registerTransport(this);
    this.bot.onSaved(() => {
      this.client = null;
    });
  }

  pacing(recipient: ActiveRecipient): { spacingMs: number } {
    return { spacingMs: recipient.telegramKind === 'group' ? TELEGRAM_GROUP_SPACING_MS : TELEGRAM_PRIVATE_SPACING_MS };
  }

  async send(recipient: ActiveRecipient, message: OutgoingNotification): Promise<void> {
    const chatId = recipient.telegramChatId;
    if (chatId === null) throw DeliveryError.rejected('noChat');
    const client = await this.activeClient();
    if (!client) throw DeliveryError.rejected('channelOff');
    try {
      await this.deliver(client, chatId, message);
    } catch (error) {
      throw await this.classify(error, recipient, chatId);
    }
  }

  /**
   * Проверка связи (шаг 187): `getMe` клиентом сохранённого включённого бота —
   * его итог обновляет и статус бота. Бот выключен — `channelOff`.
   */
  async probe(): Promise<void> {
    const client = await this.activeClient();
    if (!client) throw DeliveryError.rejected('channelOff');
    try {
      await client.getMe();
    } catch (error) {
      throw await this.classify(error);
    }
  }

  /** Бот включён и его токен — под текущим ключом (шаг 188): по состоянию в памяти, без БД. */
  isEnabled(): boolean {
    return this.bot.isEnabled();
  }

  /**
   * Кадр вернул байты — фото с подписью; документ — документ; иначе текст.
   * Кадр не загрузился — текст. Подпись длиннее 1024 — с вложением только
   * первая строка, остальное следом текстом.
   */
  private async deliver(client: TelegramClient, chatId: bigint, message: OutgoingNotification): Promise<void> {
    // Ушло позже 5 минут после постановки — связь с Telegram пропадала (ADR-0035, п. 5).
    const options = { delayed: this.clock.now() - message.createdAt.getTime() > DELAYED_AFTER_MS };
    const html = renderTelegram(message.content, options);
    const photo = message.photo ? await loadPhoto(message.photo) : null;
    if (photo || message.document) {
      const fits = html.length <= TELEGRAM_CAPTION_LIMIT;
      const caption = fits ? html : telegramHeadline(message.content);
      if (photo) await this.call((options) => client.sendPhoto(chatId, photo, caption, options));
      else if (message.document) {
        const document = message.document;
        await this.call((options) => client.sendDocument(chatId, document, caption, options));
      }
      if (fits) return;
      const rest = telegramBody(message.content, options);
      if (rest.length === 0) return;
      await this.sendText(client, chatId, joinTelegramLines(rest));
      return;
    }
    // Кнопка «Показать пропущенные» (шаг 218) — у сводки «за время без связи».
    const button = message.missedBatchId === undefined ? undefined : missedEventsButton(message.missedBatchId);
    await this.sendText(client, chatId, html, button);
  }

  /**
   * Текст длиннее 4096 — несколько сообщений по границам строк, с темпом чата
   * между ними; кнопка — под последним.
   */
  private async sendText(
    client: TelegramClient,
    chatId: bigint,
    html: TelegramHtml,
    button?: TelegramInlineButton,
  ): Promise<void> {
    const parts = splitTelegramText(html, TELEGRAM_TEXT_LIMIT);
    for (const [index, part] of parts.entries()) {
      if (index > 0) await this.clock.sleep(chatId < 0n ? TELEGRAM_GROUP_SPACING_MS : TELEGRAM_PRIVATE_SPACING_MS);
      const last = index === parts.length - 1;
      await this.call((options) =>
        client.sendMessage(chatId, part, { ...options, disablePreview: true, ...(last && button && { button }) }),
      );
    }
  }

  /**
   * Один вызов Bot API под общим лимитом. HTML не разобран — ошибка нашего кода:
   * предупреждение в лог (без текста) и один повтор без разметки.
   */
  private async call(send: (options: TelegramSendOptions) => Promise<void>): Promise<void> {
    await this.throttle();
    try {
      await send({});
    } catch (error) {
      if (!(error instanceof TelegramApiError && error.code === 400 && PARSE_ERROR.test(error.description ?? ''))) {
        throw error;
      }
      this.logger.warn(`Telegram ${error.method}: HTML markup rejected — resent without markup`);
      await this.throttle();
      await send({ plain: true });
    }
  }

  /** Не больше `TELEGRAM_GLOBAL_PER_SECOND` вызовов за любую секунду. */
  private async throttle(): Promise<void> {
    for (;;) {
      const now = this.clock.now();
      while (this.recent.length > 0 && now - this.recent[0]! >= 1_000) this.recent.shift();
      if (this.recent.length < TELEGRAM_GLOBAL_PER_SECOND) {
        this.recent.push(now);
        return;
      }
      await this.clock.sleep(this.recent[0]! + 1_000 - now);
    }
  }

  /**
   * Ответ Telegram → класс ошибки очереди (шаг 162, п. 4; шаг 186): нет сети,
   * таймаут, 5xx и 401 — канал недоступен (пауза всего канала), остальное —
   * дело одного чата. Без чата (проверка связи) отказ по чату — `rejected`.
   */
  private async classify(error: unknown, recipient?: ActiveRecipient, chatId?: bigint): Promise<DeliveryError> {
    if (error instanceof DeliveryError) return error;
    if (!(error instanceof TelegramApiError)) return DeliveryError.temporary((error as Error)?.name ?? 'unknown');
    if (error.kind !== 'api' || error.code === null) return DeliveryError.channelUnavailable(error.kind);
    const code = String(error.code);
    if (error.code === 429) return DeliveryError.rateLimited((error.retryAfterSeconds ?? 1) * 1000, code);
    if (error.code >= 500) return DeliveryError.channelUnavailable(code);
    if (error.code === 401) {
      this.client = null;
      return DeliveryError.channelUnavailable(code);
    }
    if (!recipient || chatId === undefined) return DeliveryError.rejected(code);
    const gone = recipient.telegramKind === 'group' ? 'left' : 'blocked';
    if (error.code === 403) return DeliveryError.recipientGone(gone, code);
    if (error.code === 400 && error.migrateToChatId !== undefined) {
      return this.migrate(chatId, error.migrateToChatId, code);
    }
    if (error.code === 400 && CHAT_NOT_FOUND.test(error.description ?? '')) {
      return DeliveryError.recipientGone(gone, code);
    }
    return DeliveryError.rejected(code);
  }

  /** Группа стала супергруппой: новый `chat_id` в БД (без аудита — чат тот же) и повтор. */
  private async migrate(fromChatId: bigint, toChatId: bigint, code: string): Promise<DeliveryError> {
    try {
      await this.recipients.migrateChat(this.prisma, fromChatId, toChatId);
    } catch (error) {
      // Новый чат уже у другого получателя — этому писать некуда.
      if (isUniqueViolation(error)) return DeliveryError.rejected(code);
      return DeliveryError.temporary(code);
    }
    return DeliveryError.recipientMoved(toChatId, code);
  }

  private activeClient(): Promise<TelegramClient | null> {
    if (!this.client) {
      const loading = this.bot.activeClient();
      loading.catch(() => {
        if (this.client === loading) this.client = null;
      });
      this.client = loading;
    }
    return this.client;
  }
}

/** Кадр не загрузился (нет файла, ошибка чтения) — уходит текст. */
async function loadPhoto(photo: () => Promise<Uint8Array | null>): Promise<Uint8Array | null> {
  try {
    const bytes = await photo();
    return bytes && bytes.length > 0 ? bytes : null;
  } catch {
    return null;
  }
}

/**
 * Делит готовый HTML на части не длиннее `limit` по границам строк. Строка
 * длиннее предела (одна) режется по символам — но не внутри тега и не внутри
 * `&amp;`-сущности.
 */
export function splitTelegramText(html: TelegramHtml, limit: number): TelegramHtml[] {
  if (html.length <= limit) return [html];
  const parts: TelegramHtml[] = [];
  let current: TelegramHtml[] = [];
  let length = 0;
  const flush = (): void => {
    if (current.length > 0) parts.push(joinTelegramLines(current));
    current = [];
    length = 0;
  };
  for (const line of telegramLines(html)) {
    for (const piece of cutLine(line, limit)) {
      const added = (current.length > 0 ? 1 : 0) + piece.length;
      if (length + added > limit) flush();
      length += (current.length > 0 ? 1 : 0) + piece.length;
      current.push(piece);
    }
  }
  flush();
  return parts;
}

function cutLine(line: TelegramHtml, limit: number): TelegramHtml[] {
  if (line.length <= limit) return [line];
  const pieces: TelegramHtml[] = [];
  let rest = line.html;
  while (rest.length > limit) {
    let cut = limit;
    const tagStart = rest.lastIndexOf('<', cut);
    if (tagStart > rest.lastIndexOf('>', cut - 1) && tagStart > 0) cut = tagStart;
    const entityStart = rest.lastIndexOf('&', cut - 1);
    // Самая длинная сущность здесь — `&quot;` (6 знаков).
    if (entityStart > 0 && cut - entityStart < 6 && rest.indexOf(';', entityStart) >= cut) cut = entityStart;
    pieces.push(TelegramHtml.trusted(rest.slice(0, cut)));
    rest = rest.slice(cut);
  }
  pieces.push(TelegramHtml.trusted(rest));
  return pieces;
}
