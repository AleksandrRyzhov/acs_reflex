import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import {
  DELAYED_AFTER_MS,
  DeliveryError,
  NotificationOutbox,
  type ActiveRecipient,
  type NotificationTransport,
  type OutgoingNotification,
} from '../delivery/notification-outbox';
import { OUTBOX_CLOCK, type OutboxClock } from '../delivery/outbox-clock';
import { NOTIFICATION_TIME_ZONE } from '../router/router-settings';
import { classifySmtpError } from './classify-smtp-error';
import { MAIL_FRAME_CID, renderEmail } from './mail-render';
import { isSmtpError, type MailMessage } from './mail-sender';
import { MailSettingsService } from './mail-settings.service';

/** Темп одному адресу (шаг 170, п. 4). */
export const MAIL_SPACING_MS = 2_000;
/** Писем в полёте одновременно — по числу соединений пула SMTP (шаг 169). */
export const MAIL_MAX_IN_FLIGHT = 2;
/** Окно лимита «писем в час». */
const MAIL_RATE_WINDOW_MS = 60 * 60_000;

/**
 * Транспорт почты для очереди доставки (шаг 170; ADR-0034, п. 3, 6, 8): каждому
 * получателю — своё письмо (один адрес в `To`, без копий), сообщение → письмо
 * (`renderEmail`), ответ SMTP → класс ошибки (`classifySmtpError`).
 *
 * Темп: адрес — не чаще раза в 2 с, в полёте — 2 письма, всего — не больше
 * `max_per_hour` настроек за любой час (скользящее окно в памяти): лишние ждут.
 * Почта выключена или не настроена — сообщение выбрасывается с записью `mailOff`.
 */
@Injectable()
export class MailTransport implements NotificationTransport, OnModuleInit, OnModuleDestroy {
  readonly channel = 'email' as const;
  readonly maxInFlight = MAIL_MAX_IN_FLIGHT;
  /** Моменты отправок за последний час — общий лимит. */
  private readonly recent: number[] = [];
  private readonly abort = new AbortController();

  constructor(
    private readonly settings: MailSettingsService,
    private readonly outbox: NotificationOutbox,
    @Inject(OUTBOX_CLOCK) private readonly clock: OutboxClock,
    @Inject(NOTIFICATION_TIME_ZONE) private readonly timeZone: string,
  ) {}

  onModuleInit(): void {
    this.outbox.registerTransport(this);
  }

  onModuleDestroy(): void {
    this.abort.abort();
  }

  pacing(): { spacingMs: number } {
    return { spacingMs: MAIL_SPACING_MS };
  }

  async send(recipient: ActiveRecipient, message: OutgoingNotification): Promise<void> {
    if (!recipient.email) throw DeliveryError.rejected('noAddress');
    if (!this.settings.activeSender()) throw DeliveryError.rejected('mailOff');
    const mail = await this.compose(recipient.email, message);
    await this.throttle();
    if (this.abort.signal.aborted) throw DeliveryError.temporary('shutdown');
    // Отправитель — после ожидания: настройки могли смениться (прежний пул закрыт).
    const sender = this.settings.activeSender();
    if (!sender) throw DeliveryError.rejected('mailOff');
    try {
      await sender.send(mail);
    } catch (error) {
      if (isSmtpError(error)) throw classifySmtpError(error);
      throw DeliveryError.temporary((error as Error)?.name ?? 'unknown');
    }
  }

  /** Проверка связи (шаг 187): вход на SMTP без письма. Почта выключена — `mailOff`. */
  async probe(): Promise<void> {
    const sender = this.settings.activeSender();
    if (!sender) throw DeliveryError.rejected('mailOff');
    try {
      await sender.verify();
    } catch (error) {
      if (isSmtpError(error)) throw classifySmtpError(error);
      throw DeliveryError.channelUnavailable((error as Error)?.name ?? 'unknown');
    }
  }

  /** Почта включена и настроена (шаг 188): есть действующий отправитель. */
  isEnabled(): boolean {
    return this.settings.activeSender() !== null;
  }

  private async compose(to: string, message: OutgoingNotification): Promise<MailMessage> {
    const photo = message.photo ? await loadPhoto(message.photo) : null;
    const rendered = renderEmail(message.content, {
      timeZone: this.timeZone,
      report: message.source.kind === 'delivery',
      photo: photo !== null,
      ...(message.document ? { document: message.document } : {}),
      ...(message.mail ? { layout: message.mail } : {}),
      delayed: this.clock.now() - message.createdAt.getTime() > DELAYED_AFTER_MS,
    });
    const attachments: NonNullable<MailMessage['attachments']>[number][] = [];
    if (photo) attachments.push({ filename: 'frame.jpg', contentType: 'image/jpeg', content: photo, cid: MAIL_FRAME_CID });
    if (message.document) {
      attachments.push({ filename: message.document.name, contentType: message.document.mime, content: message.document.bytes });
    }
    return { to, ...rendered, ...(attachments.length > 0 ? { attachments } : {}) };
  }

  /** Не больше `max_per_hour` писем за любой час: лишнее ждёт, пока окно не освободится. */
  private async throttle(): Promise<void> {
    while (!this.abort.signal.aborted) {
      const now = this.clock.now();
      while (this.recent.length > 0 && now - this.recent[0]! >= MAIL_RATE_WINDOW_MS) this.recent.shift();
      if (this.recent.length < this.settings.messagesPerHour()) {
        this.recent.push(now);
        return;
      }
      await this.clock.sleep(this.recent[0]! + MAIL_RATE_WINDOW_MS - now, this.abort.signal);
    }
  }
}

/** Кадр не загрузился (нет файла, ошибка чтения) — письмо уходит без него. */
async function loadPhoto(photo: () => Promise<Uint8Array | null>): Promise<Uint8Array | null> {
  try {
    const bytes = await photo();
    return bytes && bytes.length > 0 ? bytes : null;
  } catch {
    return null;
  }
}
