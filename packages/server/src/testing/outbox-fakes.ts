import type { DeliveryChannel, NotificationPriority, NotificationRecipientStatus } from '@reflex/shared';
import type {
  ActiveRecipient,
  DeliveryError,
  NotificationTransport,
  OutgoingNotification,
  RecipientDirectory,
  RecipientSnapshot,
} from '../modules/notifications/delivery/delivery-types';
import type { VirtualClock } from './virtual-clock';

/** Подставной транспорт очереди доставки: запоминает отправки с моментом, отказы — по сценарию. */
export class FakeTransport implements NotificationTransport {
  readonly sent: { recipientId: string | null; title: string; at: number }[] = [];
  /** Доставленные сообщения целиком — вложения после перезапуска. */
  readonly delivered: OutgoingNotification[] = [];
  readonly attempts: { title: string; at: number }[] = [];
  /** Что ответить на попытку: `undefined` — доставлено. */
  fail: (message: OutgoingNotification, attempt: number) => DeliveryError | undefined = () => undefined;
  /** Пока задан — отправка висит (переполнение очереди, остановка). */
  gate: Promise<void> | null = null;
  /** Моменты проверок связи (шаг 187). */
  readonly probes: number[] = [];
  /** Что ответить на проверку связи номер `attempt`: `undefined` — связь есть. */
  probeFail: (attempt: number) => DeliveryError | undefined = () => undefined;
  /** Канал включён (шаг 188). */
  enabled = true;

  constructor(
    readonly channel: DeliveryChannel,
    private readonly clock: VirtualClock,
    private readonly spacingMs = 0,
    readonly maxInFlight = 4,
  ) {}

  pacing(): { spacingMs: number } {
    return { spacingMs: this.spacingMs };
  }

  async send(recipient: ActiveRecipient, message: OutgoingNotification): Promise<void> {
    const title = message.content.title;
    this.attempts.push({ title, at: this.clock.now() });
    if (this.gate) await this.gate;
    const error = this.fail(message, this.attempts.filter((attempt) => attempt.title === title).length);
    if (error) throw error;
    this.sent.push({ recipientId: recipient.id, title, at: this.clock.now() });
    this.delivered.push(message);
  }

  async probe(): Promise<void> {
    this.probes.push(this.clock.now());
    const error = this.probeFail(this.probes.length);
    if (error) throw error;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  titles(): string[] {
    return this.sent.map((sent) => sent.title);
  }
}

/** Справочник получателей в памяти. */
export class FakeDirectory implements RecipientDirectory {
  readonly recipients = new Map<string, RecipientSnapshot>();
  readonly gone: { id: string; status: string }[] = [];

  add(id: string, options: { status?: NotificationRecipientStatus; channel?: DeliveryChannel } = {}): string {
    this.recipients.set(id, {
      id,
      name: `Получатель ${id}`,
      channel: options.channel ?? 'telegram',
      status: options.status ?? 'active',
      telegramChatId: 1000n + BigInt(this.recipients.size),
      telegramKind: 'private',
      email: null,
    });
    return id;
  }

  async find(id: string): Promise<RecipientSnapshot | null> {
    return this.recipients.get(id) ?? null;
  }

  async markGone(recipient: ActiveRecipient & { id: string }, status: 'blocked' | 'left'): Promise<void> {
    this.gone.push({ id: recipient.id, status });
  }

  forget(): void {}
}

/** Сообщение получателю из таблицы с заголовком `title`. */
export function fakeMessage(
  clock: VirtualClock,
  recipientId: string,
  title: string,
  priority: NotificationPriority = 'normal',
): OutgoingNotification {
  return {
    recipientId,
    content: { icon: '🟢', title, lines: [], at: new Date(clock.now()).toISOString(), late: false, priority, trigger: null },
    source: { kind: 'test', label: 'Проверка связи' },
    createdAt: new Date(clock.now()),
  };
}
