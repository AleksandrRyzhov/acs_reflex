import { randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import {
  AppException,
  INTERCOM_TALK_CHUNK_MAX_BYTES,
  UI_MESSAGES,
  type IntercomStatus,
  type IntercomTalkEndReason,
  type IntercomTalkStarted,
} from '@reflex/shared';
import type { User } from '../../../../generated/prisma/client';
import { DomainEventsService, type Unsubscribe } from '../../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../../common/events/outbox-poker';
import { withDomainEvents } from '../../../common/events/with-domain-events';
import { AppConfigService } from '../../../config/app-config.service';
import { PrismaService } from '../../../database/prisma.service';
import { AuditWriter, type AuditActor, type AuditWriteInput } from '../../audit/audit.writer';
import { SessionCacheService } from '../../auth/session-cache.service';
import { addressOf, DeviceClients, endpointOf } from '../../devices/connection/device-clients';
import { DeviceConnections } from '../../devices/connection/device-connections';
import { toDeviceException } from '../../devices/connection/device-errors';
import { DEVICE_SECRET_CIPHER, type DeviceSecretCipher } from '../../devices/credentials/device-secret-cipher';
import type { RuntimeDevice } from '../../devices/devices.repository';
import { IsapiDriver } from '../../devices/driver/isapi-driver';
import { IsapiError } from '../../devices/isapi/isapi-errors';
import { DeviceLanes } from '../../devices/runtime/device-lanes';
import { TransientEventsPublisher } from '../../sse/transient-events.publisher';
import { IntercomDevices } from '../intercom-devices';
import { CLOSING_ENTRIES, IntercomMediaHub } from '../media/intercom-media-hub';
import {
  INTERCOM_TALK_SETTINGS,
  TALK_BYTES_PER_SECOND,
  TALK_DECLARED_SPARE_SECONDS,
  type IntercomTalkSettings,
} from './intercom-talk.settings';
import { TalkAudioSink, type TalkSinkCloseReason } from './talk-audio-sink';

/** Куда писать голос оператора. `TalkAudioSink` — канал терминала; у SIP-вызова приёмник свой (шаг 216). */
export interface TalkChannel {
  write(chunk: Uint8Array): void;
  close(): void;
}

const AUDIO_DATA_PATH = (sessionId: string | null) =>
  `/ISAPI/System/TwoWayAudio/channels/1/audioData${sessionId === null ? '' : `?sessionId=${encodeURIComponent(sessionId)}`}`;

interface Talk {
  readonly talkId: string;
  readonly device: RuntimeDevice;
  readonly user: NonNullable<AuditActor>;
  /** Сессия, из которой начат разговор: её отзыв (выход) закрывает разговор. */
  readonly sessionTokenHash: string;
  readonly sessionId: string | null;
  readonly sink: TalkChannel;
  /** `false` — канал TwoWayAudio не открывали (SIP-вызов, шаг 215): закрывать его нечем. */
  readonly ownsChannel: boolean;
  readonly startedAt: Date;
  /** `performance.now()` начала и последнего куска. */
  readonly startedAtMs: number;
  lastAudioAtMs: number;
  /** Предел этого разговора: `talkTime` терминала, не больше `maxTalkMs`. */
  readonly limitMs: number;
  lastSeq: number;
  /** Завершается: куски больше не принимаются, канал терминала ещё закрывается. */
  ended: Promise<void> | null;
}

/** Устройство занято на время открытия канала, пока разговора ещё нет. */
interface Opening {
  readonly userId: string;
  readonly userName: string;
  readonly sessionTokenHash: string;
  /** Пока открывали, наступило то, что закрыло бы разговор. */
  cancelled: IntercomTalkEndReason | null;
}

/**
 * Разговор оператора с терминалом (шаг 176, ADR-0033, п. 3–6).
 *
 * - **Один разговор на устройство** (`voicetalkNums = 1`, Д12): другой
 *   оператор получает `intercom.talkBusy` с именем говорящего.
 * - Управление (`TwoWayAudio/open`, `close`) — через `DeviceLane` с
 *   приоритетом `door`; звук — `TalkAudioSink` мимо очереди: разговор не держит
 *   ни дверь, ни синхронизацию (Д10).
 * - **Автозавершение:** нет звука `silenceMs` (10 с); предел — `talkTime`
 *   терминала, не больше 300 с; оператор закрыл последнее видео устройства;
 *   отзыв сессии (выход), смена прав, отключение или удаление пользователя;
 *   устройство ушло со связи, выключено, удалено или сменило адрес и пароль;
 *   терминал оборвал приём звука; остановка сервера.
 * - Журнал — `intercom.talkStarted` и `intercom.talkEnded` (длительность,
 *   причина словами) после фактического открытия и закрытия канала; кусок
 *   звука не пишется ни в журнал, ни в БД, ни в лог.
 *
 * Состояние — только в памяти (износ SD): после перезапуска разговоров нет,
 * застрявший канал терминала освобождается при следующем открытии.
 */
@Injectable()
export class IntercomTalks implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(IntercomTalks.name);
  private readonly talks = new Map<string, Talk>();
  private readonly byId = new Map<string, Talk>();
  private readonly opening = new Map<string, Opening>();
  private readonly unsubscribes: Unsubscribe[] = [];
  private ticker: ReturnType<typeof setInterval> | null = null;
  private endedListener: ((talkId: string, userId: string, reason: IntercomTalkEndReason) => void) | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly devices: IntercomDevices,
    private readonly clients: DeviceClients,
    private readonly lanes: DeviceLanes,
    private readonly connections: DeviceConnections,
    @Inject(DEVICE_SECRET_CIPHER) private readonly cipher: DeviceSecretCipher,
    private readonly audit: AuditWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
    private readonly transientEvents: TransientEventsPublisher,
    private readonly sessions: SessionCacheService,
    private readonly hub: IntercomMediaHub,
    @Inject(INTERCOM_TALK_SETTINGS) private readonly settings: IntercomTalkSettings,
    private readonly config: AppConfigService,
  ) {}

  onModuleInit(): void {
    // Домофония выключена (ADR-0052): разговоров нет — подписки не ставим.
    if (!this.config.intercomEnabled) return;
    const endUser = ({ userId }: { userId: string }): void => this.endWhere((who) => who.userId === userId, 'permissions');
    this.unsubscribes.push(
      this.domainEvents.on('user.permissionsChanged', endUser),
      this.domainEvents.on('user.deactivated', endUser),
      this.domainEvents.on('user.deleted', endUser),
      this.domainEvents.on('device.connectionChanged', ({ deviceId, online }) => {
        if (!online) this.endDevice(deviceId, 'deviceOffline');
      }),
      this.domainEvents.on('audit.committed', ({ entries }) => {
        for (const entry of entries) {
          if (entry.deviceId !== null && CLOSING_ENTRIES.has(entry.type)) this.endDevice(entry.deviceId, 'deviceOffline');
        }
      }),
      this.sessions.onRevoked((tokenHash) => this.endWhere((who) => who.sessionTokenHash === tokenHash, 'loggedOut')),
      this.hub.onViewerLeft((deviceId, userId) => {
        const talk = this.talks.get(deviceId);
        if (talk?.user.id === userId) void this.end(talk, 'mediaClosed');
      }),
    );
  }

  /** Конец разговора (шаг 215): движок вызова кладёт трубку. Не ждать `end` из слушателя — тот ещё не завершился. */
  onEnded(listener: (talkId: string, userId: string, reason: IntercomTalkEndReason) => void): void {
    this.endedListener = listener;
  }

  /** Конец не от оператора: нет RTP от терминала (шаг 216) и прочие причины движка. */
  endTalk(talkId: string, reason: IntercomTalkEndReason): Promise<void> {
    const talk = this.byId.get(talkId);
    if (!talk) return Promise.resolve();
    return this.end(talk, reason);
  }

  async onModuleDestroy(): Promise<void> {
    for (const unsubscribe of this.unsubscribes.splice(0)) unsubscribe();
    for (const opening of this.opening.values()) opening.cancelled = 'shutdown';
    await Promise.all([...this.talks.values()].map((talk) => this.end(talk, 'shutdown')));
  }

  async start(deviceId: string, user: User, sessionTokenHash: string): Promise<IntercomTalkStarted> {
    const device = await this.devices.available(deviceId);
    const current = this.talks.get(deviceId);
    // Тот же оператор нажал «Говорить» снова (перезагрузил страницу) — прежний разговор уступает новому.
    if (current && current.user.id === user.id) await this.end(current, 'operator');
    else if (current?.ended) await current.ended;
    this.assertFree(device);

    const opening: Opening = { userId: user.id, userName: user.displayName, sessionTokenHash, cancelled: null };
    this.opening.set(device.id, opening);
    let sessionId: string | null;
    let sink: TalkAudioSink;
    let limitMs: number;
    try {
      sessionId = await this.openChannel(device);
      limitMs = Math.min((device.capabilities?.talkTimeSeconds ?? Number.POSITIVE_INFINITY) * 1_000, this.settings.maxTalkMs);
      try {
        sink = await this.openSink(device, sessionId, limitMs);
      } catch (error) {
        await this.closeChannel(device, sessionId);
        throw error;
      }
    } catch (error) {
      this.opening.delete(device.id);
      throw await this.deviceError(device, error);
    }

    return this.admit(device, user, sessionTokenHash, sessionId, sink, limitMs, true, opening);
  }

  /**
   * Разговор без канала TwoWayAudio (шаг 215): звук принимает `sink`.
   * SIP не открывает TwoWayAudio — это кнопка «Центр» (шаг 178). Голос пишет `SipRtpTalkSink`.
   * Тишина, предел времени, выход и обрыв связи — те же, что у `start`.
   */
  async startWithSink(
    deviceId: string,
    user: User,
    sessionTokenHash: string,
    sink: TalkChannel,
  ): Promise<IntercomTalkStarted> {
    const device = await this.devices.available(deviceId);
    const current = this.talks.get(deviceId);
    if (current && current.user.id === user.id) await this.end(current, 'operator');
    else if (current?.ended) await current.ended;
    this.assertFree(device);

    const opening: Opening = { userId: user.id, userName: user.displayName, sessionTokenHash, cancelled: null };
    this.opening.set(device.id, opening);
    const limitMs = Math.min((device.capabilities?.talkTimeSeconds ?? Number.POSITIVE_INFINITY) * 1_000, this.settings.maxTalkMs);
    return this.admit(device, user, sessionTokenHash, null, sink, limitMs, false, opening);
  }

  private async admit(
    device: RuntimeDevice,
    user: User,
    sessionTokenHash: string,
    sessionId: string | null,
    sink: TalkChannel,
    limitMs: number,
    ownsChannel: boolean,
    opening: Opening,
  ): Promise<IntercomTalkStarted> {
    const startedAtMs = performance.now();
    const talk: Talk = {
      talkId: randomBytes(16).toString('hex'),
      device,
      user: { id: user.id, login: user.login, displayName: user.displayName },
      sessionTokenHash,
      sessionId,
      sink,
      ownsChannel,
      startedAt: new Date(),
      startedAtMs,
      lastAudioAtMs: startedAtMs,
      limitMs,
      lastSeq: -1,
      ended: null,
    };
    this.opening.delete(device.id);
    this.talks.set(device.id, talk);
    this.byId.set(talk.talkId, talk);
    this.ticker ??= setInterval(() => this.tick(), this.settings.tickMs);

    if (opening.cancelled !== null) {
      // Пока открывали канал, оператор вышел, права сменились, устройство пропало или оборвало звук.
      await this.end(talk, opening.cancelled);
      throw new AppException('intercom.talkNotFound');
    }
    try {
      await this.journal({ type: 'intercom.talkStarted', actor: talk.user, target: { device }, params: { name: device.name } });
    } catch (error) {
      await this.end(talk, 'shutdown', { journal: false });
      throw error;
    }
    this.transientEvents.publish({ type: 'intercom.talkChanged', deviceId: device.id });
    this.logger.log(`Intercom talk device ${device.id}: started`);
    return { talkId: talk.talkId };
  }

  /**
   * Кусок голоса оператора. Дубль и опоздавший (`seq` не больше последнего) —
   * игнор; пропуск тишиной не заполняется. Ни журнала, ни БД, ни лога.
   */
  push(talkId: string, userId: string, seq: number, chunk: Uint8Array): void {
    const talk = this.owned(talkId, userId);
    if (chunk.length > INTERCOM_TALK_CHUNK_MAX_BYTES) {
      throw new AppException('intercom.talkChunkTooLarge', { max: INTERCOM_TALK_CHUNK_MAX_BYTES });
    }
    if (chunk.length === 0 || seq <= talk.lastSeq) return;
    talk.lastSeq = seq;
    talk.lastAudioAtMs = performance.now();
    talk.sink.write(chunk);
  }

  /** Оператор завершил разговор. */
  async stop(talkId: string, userId: string): Promise<void> {
    await this.end(this.owned(talkId, userId), 'operator');
  }

  async status(deviceId: string): Promise<IntercomStatus> {
    const device = await this.devices.find(deviceId);
    const talk = this.talks.get(device.id);
    return {
      talking: talk && !talk.ended ? { userId: talk.user.id, userName: talk.user.displayName, startedAt: talk.startedAt.toISOString() } : null,
      viewers: this.hub.viewersOf(device.id),
      online: this.devices.online(device.id),
    };
  }

  /** Разговоры — для тестов. */
  get state(): { talks: number } {
    return { talks: this.talks.size };
  }

  private assertFree(device: RuntimeDevice): void {
    const talk = this.talks.get(device.id);
    const userName = talk ? talk.user.displayName : this.opening.get(device.id)?.userName;
    if (userName !== undefined) throw new AppException('intercom.talkBusy', { name: device.name, deviceId: device.id, userName });
  }

  /** Чужой разговор и завершённый неразличимы: `intercom.talkNotFound`. */
  private owned(talkId: string, userId: string): Talk {
    const talk = this.byId.get(talkId);
    if (!talk || talk.user.id !== userId || talk.ended) throw new AppException('intercom.talkNotFound');
    return talk;
  }

  /**
   * `open`; канал занят (`invalidOperation`, Д12), а своего разговора у нас
   * нет — это сеанс, чей `close` не дошёл (сервер перезапускался): `close` без
   * `sessionId` его снимает (Д5), и `open` ещё раз. Снова занят — `talkRefused`.
   */
  private async openChannel(device: RuntimeDevice): Promise<string | null> {
    try {
      return (await this.control(device, (driver, signal) => driver.openTalk({ signal }))).sessionId;
    } catch (error) {
      if (!isInvalidOperation(error)) throw error;
    }
    this.logger.log(`Intercom talk device ${device.id}: audio channel busy, releasing it`);
    await this.control(device, (driver, signal) => driver.closeTalk(null, { signal }));
    try {
      return (await this.control(device, (driver, signal) => driver.openTalk({ signal }))).sessionId;
    } catch (error) {
      if (isInvalidOperation(error)) throw new AppException('intercom.talkRefused', { name: device.name, deviceId: device.id });
      throw error;
    }
  }

  /** Ошибка закрытия — в лог: канал снимет следующий `open` (`openChannel`). */
  private async closeChannel(device: RuntimeDevice, sessionId: string | null): Promise<void> {
    try {
      await this.control(device, (driver, signal) => driver.closeTalk(sessionId, { signal }));
    } catch (error) {
      this.logger.warn(`Intercom talk device ${device.id}: close failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * Ответ и отбой вызова «Центра» (шаг 178): `PUT VideoIntercom/callSignal` в
   * очереди устройства, как `TwoWayAudio/open`. Ошибка — вызывающему.
   */
  async callSignal(deviceId: string, cmdType: 'answer' | 'hangUp'): Promise<void> {
    const device = await this.devices.available(deviceId);
    await this.control(device, (driver, signal) => driver.callSignal(cmdType, { signal }));
  }

  /** Короткая операция — в очереди устройства с приоритетом двери, клиент — по слоту (как у двери). */
  private control<T>(device: RuntimeDevice, call: (driver: IsapiDriver, signal: AbortSignal) => Promise<T>): Promise<T> {
    const main = this.clients.clientOf(device);
    const reserved = this.clients.doorClientOf(device);
    return this.lanes
      .laneOf(device.id)
      .run('door', ({ signal, slot }) => call(new IsapiDriver(slot === 'reserved' ? reserved : main, null), signal));
  }

  private openSink(device: RuntimeDevice, sessionId: string | null, limitMs: number): Promise<TalkAudioSink> {
    const password = this.cipher.decrypt(device.id, {
      nonce: device.passwordNonce!,
      ciphertext: device.passwordCipher!,
      tag: device.passwordTag!,
      keyId: device.passwordKeyId!,
    });
    const bytes = (ms: number) => Math.ceil((ms / 1_000) * TALK_BYTES_PER_SECOND);
    return TalkAudioSink.open(
      { endpoint: endpointOf(device), credentials: { login: device.login!, password }, authGuard: this.clients.guardOf(device.id) },
      AUDIO_DATA_PATH(sessionId),
      {
        declaredBytes: bytes(limitMs + TALK_DECLARED_SPARE_SECONDS * 1_000),
        prebufferBytes: bytes(this.settings.prebufferMs),
        maxQueuedBytes: bytes(this.settings.maxQueuedMs),
        connectTimeoutMs: this.settings.connectTimeoutMs,
      },
      (reason) => void this.onSinkClosed(device, reason),
    );
  }

  private async onSinkClosed(device: RuntimeDevice, reason: TalkSinkCloseReason): Promise<void> {
    this.logger.log(`Intercom talk device ${device.id}: audio connection ended (${reason})`);
    // Пароль не принят — как у двери: запомнить до того, как кто-то узнает (ADR-0012).
    if (reason === 'authFailed') {
      try {
        await this.connections.recordAuthFailure(device);
      } catch (error) {
        this.logger.warn(`Intercom talk device ${device.id}: auth failure not recorded: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const talk = this.talks.get(device.id);
    if (talk?.device === device) await this.end(talk, 'deviceDropped');
    else this.cancelOpening(device.id, 'deviceDropped');
  }

  /** Отказ терминала — тем же текстом, что у двери; отказ пароля запоминается до ответа оператору (ADR-0012). */
  private async deviceError(device: RuntimeDevice, error: unknown): Promise<unknown> {
    if (!(error instanceof IsapiError)) return error;
    if (error.kind === 'authFailed') await this.connections.recordAuthFailure(device);
    return toDeviceException(error, { id: device.id, name: device.name, address: addressOf(device) });
  }

  private tick(): void {
    const now = performance.now();
    for (const talk of this.talks.values()) {
      if (talk.ended) continue;
      if (now - talk.startedAtMs >= talk.limitMs) void this.end(talk, 'timeLimit');
      else if (now - talk.lastAudioAtMs >= this.settings.silenceMs) void this.end(talk, 'silence');
    }
  }

  private endDevice(deviceId: string, reason: IntercomTalkEndReason): void {
    this.cancelOpening(deviceId, reason);
    const talk = this.talks.get(deviceId);
    if (talk) void this.end(talk, reason);
  }

  private cancelOpening(deviceId: string, reason: IntercomTalkEndReason): void {
    const opening = this.opening.get(deviceId);
    if (opening) opening.cancelled ??= reason;
  }

  private endWhere(match: (who: { userId: string; sessionTokenHash: string }) => boolean, reason: IntercomTalkEndReason): void {
    for (const talk of [...this.talks.values()]) {
      if (match({ userId: talk.user.id, sessionTokenHash: talk.sessionTokenHash })) void this.end(talk, reason);
    }
    for (const [deviceId, opening] of this.opening) if (match(opening)) this.cancelOpening(deviceId, reason);
  }

  /**
   * `sink.close` → `close` канала → запись в журнал → SSE. Повторный вызов
   * ждёт первый. Ошибка закрытия — в лог, состояние очищается всё равно.
   */
  private end(talk: Talk, reason: IntercomTalkEndReason, options: { journal: boolean } = { journal: true }): Promise<void> {
    if (talk.ended) return talk.ended;
    talk.ended = (async () => {
      this.byId.delete(talk.talkId);
      talk.sink.close();
      if (talk.ownsChannel) await this.closeChannel(talk.device, talk.sessionId);
      const seconds = (performance.now() - talk.startedAtMs) / 1_000;
      if (options.journal) {
        try {
          await this.journal({
            type: 'intercom.talkEnded',
            actor: talk.user,
            target: { device: talk.device },
            params: {
              name: talk.device.name,
              reason: UI_MESSAGES.intercom.talkEndReasons[reason],
              duration: UI_MESSAGES.intercom.talkDuration(seconds),
            },
          });
        } catch (error) {
          this.logger.warn(`Intercom talk device ${talk.device.id}: journal failed: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      if (this.talks.get(talk.device.id) === talk) this.talks.delete(talk.device.id);
      if (this.talks.size === 0 && this.ticker !== null) {
        clearInterval(this.ticker);
        this.ticker = null;
      }
      this.transientEvents.publish({ type: 'intercom.talkChanged', deviceId: talk.device.id });
      this.logger.log(`Intercom talk device ${talk.device.id}: ended (${reason})`);
      try {
        this.endedListener?.(talk.talkId, talk.user.id, reason);
      } catch (error) {
        this.logger.warn(
          `Intercom talk device ${talk.device.id}: end listener failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    })();
    return talk.ended;
  }

  private async journal(entry: AuditWriteInput): Promise<void> {
    await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      await this.audit.write(tx, entry);
      return { result: undefined };
    });
  }
}

function isInvalidOperation(error: unknown): boolean {
  return error instanceof IsapiError && error.kind === 'status' && error.subStatusCode === 'invalidOperation';
}
