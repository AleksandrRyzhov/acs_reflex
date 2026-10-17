import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  AppException,
  formatErrorMessage,
  UI_MESSAGES,
  type SaveTelegramBotDto,
  type TelegramBotView,
} from '@reflex/shared';
import type { TelegramBot, User } from '../../../../generated/prisma/client';
import { MasterKeyCipher, type EncryptedSecret } from '../../../common/crypto/master-key-cipher';
import { DomainEventsService } from '../../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../../common/events/outbox-poker';
import { withDomainEvents } from '../../../common/events/with-domain-events';
import { PrismaService } from '../../../database/prisma.service';
import { AuditWriter } from '../../audit/audit.writer';
import { NotificationOutbox } from '../delivery/notification-outbox';
import { NotificationRecipientsRepository } from '../recipients/notification-recipients.repository';
import { TelegramApiError } from './telegram-api-error';
import { TelegramBotRepository, storedSecret } from './telegram-bot.repository';
import { TelegramBotState } from './telegram-bot-state';
import { TELEGRAM_API_BASE, TelegramClient, type TelegramBotIdentity } from './telegram-client';

/** DI-токен шифра секретов бота: MasterKeyCipher с назначением `telegram` (ADR-0032, п. 2). */
export const TELEGRAM_SECRET_CIPHER = Symbol('TELEGRAM_SECRET_CIPHER');

/** AAD токена и прокси: шифртекст принадлежит строке настроек бота. */
const BOT_AAD = 'telegram-bot';

/** Ответы Telegram на незнакомый токен: 401 (отозван или неверен), 403, 404 (искажён). */
const TOKEN_REJECTED_CODES = new Set([401, 403, 404]);

/**
 * Настройки бота (шаг 159, ADR-0032): токен и прокси хранятся зашифрованными и
 * не покидают сервер; новый токен проверяется `getMe` до транзакции (HTTP — вне её).
 */
@Injectable()
export class TelegramBotService implements OnModuleInit {
  /** Кто ждёт сохранения настроек — опрос бота перезапускается (шаг 160). */
  private readonly savedListeners = new Set<() => void>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: TelegramBotRepository,
    private readonly state: TelegramBotState,
    private readonly audit: AuditWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
    @Inject(TELEGRAM_SECRET_CIPHER) private readonly cipher: MasterKeyCipher,
    @Inject(TELEGRAM_API_BASE) private readonly apiBase: string,
    private readonly recipients: NotificationRecipientsRepository,
    private readonly delivery: NotificationOutbox,
  ) {}

  async onModuleInit(): Promise<void> {
    this.applyConfig(await this.repository.find(this.prisma));
  }

  async view(): Promise<TelegramBotView> {
    const row = await this.repository.find(this.prisma);
    // По строке, а не только по состоянию: ответ верен, даже если состояние отстало.
    this.applyConfig(row);
    const calls = this.state.calls();
    return {
      configured: row?.tokenCipher != null,
      enabled: row?.enabled ?? false,
      botUsername: row?.botUsername ?? null,
      proxyConfigured: row?.proxyCipher != null,
      status: this.state.status(),
      lastErrorCode: calls.lastErrorCode,
      lastOkAt: calls.lastOkAt?.toISOString() ?? null,
      delivery: this.deliveryCounters(),
    };
  }

  async save(dto: SaveTelegramBotDto, actor: User): Promise<TelegramBotView> {
    const current = await this.repository.find(this.prisma);
    const hasToken = dto.token !== undefined || current?.tokenCipher != null;
    if (dto.enabled && !hasToken) {
      throw new AppException('telegram.tokenRequired', undefined, {
        fieldErrors: { token: formatErrorMessage('telegram.tokenRequired') },
      });
    }

    // HTTP и шифрование — до транзакции.
    const me = dto.token === undefined ? null : await this.verifyToken(dto.token, this.effectiveProxy(dto, current));
    const proxy: EncryptedSecret | null | undefined =
      dto.proxyUrl === undefined ? undefined : dto.proxyUrl === null ? null : this.cipher.encrypt(BOT_AAD, dto.proxyUrl);
    const proxyConfigured = proxy === undefined ? current?.proxyCipher != null : proxy !== null;

    const saved = await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      const row = await this.repository.save(tx, {
        enabled: dto.enabled,
        updatedByUserId: actor.id,
        ...(dto.token !== undefined && me
          ? {
              token: {
                secret: this.cipher.encrypt(BOT_AAD, dto.token),
                botId: BigInt(me.id),
                botUsername: me.username,
              },
            }
          : {}),
        ...(proxy !== undefined ? { proxy } : {}),
      });
      // Только признаки (ADR-0032, п. 2): ни токена, ни адреса прокси.
      await this.audit.write(tx, {
        type: 'telegram.botSaved',
        actor,
        params: {
          changes: UI_MESSAGES.notifications.botSavedSummary({
            enabled: dto.enabled,
            tokenChanged: dto.token !== undefined,
            proxyConfigured,
          }),
        },
      });
      // Другой бот (шаг 160, п. 5): он не может писать в чаты, которые его не
      // запускали (ADR-0032, «Последствия») — все чаты Telegram нужно подключить заново.
      if (me && current?.botId != null && current.botId !== BigInt(me.id)) {
        const count = await this.recipients.unlinkAllTelegramChats(tx);
        if (count > 0) {
          await this.audit.write(tx, {
            type: 'notificationRecipient.botReplaced',
            actor,
            params: { count },
            affectedCount: count,
          });
        }
      }
      return { result: row };
    });

    if (me) {
      // Другой токен — другой бот; его getMe только что удался.
      this.state.resetCalls();
      this.state.record({ ok: true });
    }
    this.applyConfig(saved);
    for (const listener of this.savedListeners) listener();
    return this.view();
  }

  /** Подписка на сохранение настроек: опрос бота перезапускается с новым токеном или останавливается. */
  onSaved(listener: () => void): void {
    this.savedListeners.add(listener);
  }

  /** Бот включён, токен под текущим ключом — по состоянию в памяти (шаг 188: канал не `off`). */
  isEnabled(): boolean {
    return this.state.isEnabled();
  }

  /** Строка настроек — для опроса и ответов в чат. */
  findBot(): Promise<TelegramBot | null> {
    return this.repository.find(this.prisma);
  }

  /** Клиент включённого и настроенного бота; `null` — бот выключен, не настроен или под чужим ключом. */
  async activeClient(): Promise<TelegramClient | null> {
    const row = await this.repository.find(this.prisma);
    return row?.enabled ? this.clientFor(row) : null;
  }

  /** `POST /telegram/bot/check`: `getMe` сейчас. Неудача — не ошибка запроса, а статус. */
  async check(): Promise<TelegramBotView> {
    const row = await this.repository.find(this.prisma);
    this.applyConfig(row);
    const client = row ? this.clientFor(row) : null;
    if (client && row) {
      try {
        const me = await client.getMe();
        if (me.username !== row.botUsername) await this.repository.updateUsername(this.prisma, me.username);
      } catch (error) {
        if (!(error instanceof TelegramApiError)) throw error;
      }
    }
    return this.view();
  }

  /**
   * Клиент сохранённого бота, вызовы которого обновляют состояние; `null` — нет
   * токена или секрет под другим PIN_MASTER_KEY.
   */
  clientFor(row: TelegramBot): TelegramClient | null {
    const token = storedSecret(row, 'token');
    if (!token || this.keyMismatch(row)) return null;
    const proxy = storedSecret(row, 'proxy');
    return new TelegramClient(
      { token: this.cipher.decrypt(BOT_AAD, token), proxyUrl: proxy ? this.cipher.decrypt(BOT_AAD, proxy) : null },
      { baseUrl: this.apiBase, onOutcome: (outcome) => this.state.record(outcome) },
    );
  }

  /** Доставка в Telegram с запуска сервера (шаг 162). */
  private deliveryCounters(): TelegramBotView['delivery'] {
    const telegram = this.delivery.stats().channels.find((channel) => channel.channel === 'telegram');
    return {
      sent: telegram?.sent ?? 0,
      failed: telegram?.failed ?? 0,
      dropped: telegram?.dropped ?? 0,
      queued: telegram?.queued ?? 0,
    };
  }

  private async verifyToken(token: string, proxyUrl: string | null): Promise<TelegramBotIdentity> {
    // Без onOutcome: пробуемый токен — не сохранённый бот, его неудача — не статус бота.
    const client = new TelegramClient({ token, proxyUrl }, { baseUrl: this.apiBase });
    try {
      return await client.getMe();
    } catch (error) {
      if (!(error instanceof TelegramApiError)) throw error;
      if (error.kind === 'api' && error.code !== null && TOKEN_REJECTED_CODES.has(error.code)) {
        throw new AppException('telegram.tokenRejected', undefined, {
          fieldErrors: { token: formatErrorMessage('telegram.tokenRejected') },
        });
      }
      throw new AppException('telegram.unreachable');
    }
  }

  /**
   * Прокси, через который проверяется новый токен: сохраняемый или прежний.
   * Прежний под чужим ключом не прочитать — проверка идёт напрямую, а статус
   * остаётся `keyMismatch`, пока прокси не введут заново.
   */
  private effectiveProxy(dto: SaveTelegramBotDto, current: TelegramBot | null): string | null {
    if (dto.proxyUrl !== undefined) return dto.proxyUrl;
    const stored = current ? storedSecret(current, 'proxy') : null;
    if (!stored || stored.keyId !== this.cipher.keyId) return null;
    return this.cipher.decrypt(BOT_AAD, stored);
  }

  private keyMismatch(row: TelegramBot): boolean {
    return [row.tokenKeyId, row.proxyKeyId].some((keyId) => keyId !== null && keyId !== this.cipher.keyId);
  }

  private applyConfig(row: TelegramBot | null): void {
    this.state.setConfig({
      configured: row?.tokenCipher != null,
      enabled: row?.enabled ?? false,
      keyMismatch: row ? this.keyMismatch(row) : false,
    });
  }
}
