import { randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import {
  AppException,
  INTERCOM_TALK_END_REASONS,
  UI_MESSAGES,
  type DevicePlacement,
  type IncomingCallView,
  type IntercomCallMissReason,
  type IntercomCallState,
  type IntercomTalkStarted,
  type IntercomTalkEndReason,
  type PlacementDirection,
} from '@reflex/shared';
import type { User } from '../../../../generated/prisma/client';
import { Prisma } from '../../../../generated/prisma/client';
import { AppConfigService } from '../../../config/app-config.service';
import { DomainEventsService, type Unsubscribe } from '../../../common/events/domain-events.service';
import { OUTBOX_POKER, type OutboxPoker } from '../../../common/events/outbox-poker';
import { withDomainEvents } from '../../../common/events/with-domain-events';
import { PrismaService } from '../../../database/prisma.service';
import { AuditWriter, type AuditWriteInput } from '../../audit/audit.writer';
import { DeviceControlService } from '../../devices/settings/device-control.service';
import { PermissionsService } from '../../permissions/permissions.service';
import { SseHub } from '../../sse/sse.hub';
import { TransientEventsPublisher } from '../../sse/transient-events.publisher';
import { IntercomDevices } from '../intercom-devices';
import { IntercomCallSnapshots } from '../missed/intercom-call-snapshots';
import { IntercomMissedCallsRepository } from '../missed/intercom-missed-calls.repository';
import { IntercomSnapshotStore } from '../missed/intercom-snapshot-store';
import { IntercomNumbersRepository } from '../numbers/intercom-numbers.repository';
import { numbersAllowedOn } from '../numbers/number-scope.sql';
import { planSdpAnswer } from '../sip/sdp-answer';
import type { SipCallMedia } from '../sip/sip-call-media';
import { SipCallMediaService } from '../sip/sip-call-media';
import type { RtpReservation } from '../sip/rtp-ports';
import type { SipIncomingCall } from '../sip/sip-station';
import { SipStation } from '../sip/sip-station';
import { sipContactHost } from '../sip/sip-transport';
import { IntercomTalks } from '../talk/intercom-talks';
import { INTERCOM_CALL_SETTINGS, type IntercomCallSettings } from './intercom-call.settings';

/**
 * Терминал сам ждёт около 60 с и шлёт CANCEL. Раньше — посетитель положил трубку,
 * у самой минуты — «никто не ответил».
 */
const NO_ANSWER_CANCEL_MS = 55_000;

const NUMBER_SELECT = {
  id: true,
  number: true,
  name: true,
  canOpenDoor: true,
  recipients: {
    orderBy: { slot: 'asc' },
    select: { user: { select: { id: true, displayName: true, isActive: true } } },
  },
} as const satisfies Prisma.IntercomNumberSelect;

const LIVE_PHASES: ReadonlySet<string> = new Set(['ringing', 'answering', 'talking']);

type Phase = 'routing' | 'ringing' | 'answering' | 'talking' | 'lingering' | 'closing' | 'done';

interface Answerer {
  id: string;
  login: string;
  name: string;
}

/** Поток видео этого вызова. `close` рвёт ответ; клиент закрыл первым — запись снимается без `close`. */
interface CallMediaWatch {
  readonly userId: string;
  close: () => void;
}

/**
 * Чем вызов говорит с терминалом. SIP (шаг 215) — диалог станции; «Центр» (шаг 178) —
 * ISAPI `callSignal`: `ringing` и `reject` ему не нужны (отказ терминал объявит
 * «линия занята» — ADR-0042, п. 4), `hangUp` — команда в очереди устройства.
 */
interface CallLeg {
  ringing(): void;
  reject(code: number): void;
  hangUp(): void;
}

interface CallEntry {
  readonly callId: string;
  readonly origin: 'sip' | 'center';
  readonly deviceId: string;
  deviceName: string;
  placement: DevicePlacement | null;
  /** `null` — номера нет (у «Центра» не назначен). */
  numberId: string | null;
  numberValue: string;
  numberName: string;
  canOpenDoor: boolean;
  readonly recipients: Map<string, string>;
  readonly startedAt: number;
  ringingAt: number;
  talkingAt: number | null;
  answeredBy: Answerer | null;
  readonly declinedBy: Set<string>;
  readonly hidden: Set<string>;
  readonly transport: CallLeg;
  /** Диалог SIP: набранный номер, SDP, адрес RTP. У «Центра» — `null`. */
  readonly sip: SipIncomingCall | null;
  phase: Phase;
  visitorGone: boolean;
  missed: boolean;
  endedJournal: boolean;
  transportAnswered: boolean;
  talkId: string | null;
  timer: ReturnType<typeof setTimeout> | null;
  /** Открытые потоки `GET …/media`, по id зрителя. */
  readonly media: Map<string, CallMediaWatch>;
  /** Два UDP-порта. `null` после освобождения. */
  rtp: RtpReservation | null;
  /** Сокеты и SDP. `null` — не успели или вызов уже снят. */
  mediaReady: Promise<SipCallMedia | null>;
  /**
   * Снимок звонящего (шаг 217), снятый в начале звонка. Только память: ответили —
   * `null` и на диск не попадает (ADR-0033, п. 7); пропущен — в файл.
   */
  snapshot: Promise<Uint8Array | null> | null;
}

/**
 * Вызов по номеру (шаг 215) и его RTP (шаг 216); кнопка «Центр» (шаг 178) — тот же
 * движок, другой транспорт (`CenterCallTransport`). Состояние — в памяти.
 * Журнал — `intercom.call*`.
 *
 * ringing → answering → talking → ended
 * answering → ringing, если терминал не принял ответ
 * ringing → missed(noAnswer | unavailable | allDeclined | cancelled)
 */
@Injectable()
export class IntercomCalls implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(IntercomCalls.name);
  private readonly calls = new Map<string, CallEntry>();
  private readonly byDevice = new Map<string, CallEntry>();
  private readonly byTalk = new Map<string, CallEntry>();
  private readonly unsubscribes: Unsubscribe[] = [];
  private stopped = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly station: SipStation,
    private readonly sipMedia: SipCallMediaService,
    private readonly talks: IntercomTalks,
    private readonly devices: IntercomDevices,
    private readonly numbers: IntercomNumbersRepository,
    private readonly control: DeviceControlService,
    private readonly permissions: PermissionsService,
    private readonly sse: SseHub,
    private readonly transientEvents: TransientEventsPublisher,
    private readonly audit: AuditWriter,
    private readonly domainEvents: DomainEventsService,
    @Inject(OUTBOX_POKER) private readonly outbox: OutboxPoker,
    @Inject(INTERCOM_CALL_SETTINGS) private readonly settings: IntercomCallSettings,
    private readonly snapshots: IntercomCallSnapshots,
    private readonly snapshotStore: IntercomSnapshotStore,
    private readonly missedCalls: IntercomMissedCallsRepository,
  ) {}

  onModuleInit(): void {
    // Домофония выключена (ADR-0052): ни вызовов SIP, ни подписок — звонков не бывает.
    if (!this.config.intercomEnabled) return;
    this.station.onInvite((incoming) => this.accept(incoming));
    this.talks.onEnded((talkId, userId, reason) => this.onTalkEnded(talkId, userId, reason));
    const hide = ({ userId }: { userId: string }): void => this.hide(userId);
    this.unsubscribes.push(this.domainEvents.on('user.deactivated', hide), this.domainEvents.on('user.deleted', hide));
  }

  onModuleDestroy(): void {
    if (this.stopped) return;
    this.stopped = true;
    for (const unsubscribe of this.unsubscribes.splice(0)) unsubscribe();
    for (const call of [...this.calls.values()]) this.abandon(call);
  }

  /** Живые вызовы, где пользователь ещё адресат. Чужие — не видны, в том числе администратору. */
  mine(user: User): IncomingCallView[] {
    const views: IncomingCallView[] = [];
    for (const call of this.calls.values()) {
      if (this.sees(call, user.id)) views.push(this.toView(call));
    }
    views.sort((a, b) => (this.calls.get(a.callId)?.startedAt ?? 0) - (this.calls.get(b.callId)?.startedAt ?? 0));
    return views;
  }

  /**
   * Первый ответивший занимает вызов синхронно, до любого await: второй в том же
   * тике уже видит `answering` и получает 409 с именем.
   */
  async answer(callId: string, user: User, sessionTokenHash: string): Promise<{ talkId: string }> {
    const call = this.calls.get(callId);
    if (!call || !this.isRecipient(call, user.id) || call.declinedBy.has(user.id)) {
      throw new AppException('intercom.callNotFound');
    }
    if (call.phase !== 'ringing') {
      if (call.answeredBy && (call.phase === 'answering' || call.phase === 'talking' || call.phase === 'closing')) {
        throw new AppException('intercom.callAlreadyAnswered', { name: call.answeredBy.name, userId: call.answeredBy.id });
      }
      throw new AppException('intercom.callNotFound');
    }
    call.phase = 'answering';
    call.answeredBy = { id: user.id, login: user.login, name: user.displayName };
    this.closeMediaExcept(call, user.id);

    try {
      if (this.settings.admitDelayMs > 0) await Bun.sleep(this.settings.admitDelayMs);
      if (this.stopped || call.phase !== 'answering') throw this.unavailable(call);
      await this.devices.available(call.deviceId);
      // Отмена могла прийти, пока спрашивали связь: 200 уже нельзя.
      if (call.phase !== 'answering') throw this.unavailable(call);
      const started = call.sip
        ? await this.connectSip(call, call.sip, user, sessionTokenHash)
        : await this.connectCenter(call, user, sessionTokenHash);
      if (this.phaseOf(call) !== 'answering') {
        await this.talks.stop(started.talkId, user.id).catch(() => undefined);
        throw this.unavailable(call);
      }
      call.talkId = started.talkId;
      this.byTalk.set(started.talkId, call);
      call.phase = 'talking';
      // О разговорах ничего не записываем: снимок ответившего вызова выбрасывается.
      call.snapshot = null;
      call.talkingAt = Date.now();
      this.clearRing(call);
      try {
        await this.writeAnswered(call);
      } catch (error) {
        this.logger.warn(`Intercom call ${call.callId}: answer journal failed: ${error instanceof Error ? error.message : String(error)}`);
      }
      this.domainEvents.emit('intercom.callStateChanged', {
        ...this.stateBase(call, new Date()),
        state: 'answered',
        byName: user.displayName,
      });
      this.notify(call);
      return { talkId: started.talkId };
    } catch (error) {
      const phase = this.phaseOf(call);
      const sent = call.transportAnswered;
      if (sent && phase !== 'done' && phase !== 'closing') {
        call.phase = 'closing';
        try {
          call.transport.hangUp();
        } catch {
          // транзакция уже закрыта
        }
        await this.finishEnded(call, 'deviceOffline');
      } else if (!sent && call.phase === 'answering') {
        this.revertAnswering(call);
      }
      throw error;
    }
  }

  /** SIP: `200 OK` с SDP, RTP вместо RTSP, голос — в RTP (шаг 216). */
  private async connectSip(call: CallEntry, sip: SipIncomingCall, user: User, sessionTokenHash: string): Promise<IntercomTalkStarted> {
    const media = await call.mediaReady;
    if (this.phaseOf(call) !== 'answering' || !media || media.isClosed) throw this.unavailable(call);
    call.transportAnswered = sip.answer(media.sdp);
    if (!call.transportAnswered) {
      this.revertAnswering(call);
      throw this.unavailable(call);
    }
    // До фазы talking звук превью ещё глушится, а RTSP уже сменён на RTP.
    media.activate();
    return this.talks.startWithSink(call.deviceId, user, sessionTokenHash, media.sink);
  }

  /**
   * «Центр»: `callSignal answer`, затем `TwoWayAudio` (порядок разведки 173). Видео —
   * RTSP хаба 175, его не меняем. Терминал не принял ответ — снова звонит, как у SIP.
   */
  private async connectCenter(call: CallEntry, user: User, sessionTokenHash: string): Promise<IntercomTalkStarted> {
    try {
      await this.talks.callSignal(call.deviceId, 'answer');
    } catch (error) {
      this.logger.warn(`Intercom call ${call.callId}: center answer failed: ${safeError(error)}`);
      this.revertAnswering(call);
      throw this.unavailable(call);
    }
    call.transportAnswered = true;
    if (this.phaseOf(call) !== 'answering') throw this.unavailable(call);
    return this.talks.start(call.deviceId, user, sessionTokenHash);
  }

  /**
   * Нажат «Центр» (шаг 178). Тот же терминал уже звонит — тот же вызов; идёт
   * разговор — в лог. Сверх предела — в лог: отказ терминал объявил бы «линия занята»,
   * а так через ~64 с скажет «нет ответа».
   */
  ringCenter(deviceId: string): void {
    if (this.stopped) return;
    const current = this.byDevice.get(deviceId);
    if (current) {
      if (current.origin !== 'center' || current.phase === 'talking' || current.phase === 'closing') {
        this.logger.warn(`Intercom call ${current.callId}: center request on device ${deviceId} ignored (${current.origin} ${current.phase})`);
      }
      return;
    }
    if (this.calls.size >= this.limit()) {
      this.logger.warn(`Intercom center call on device ${deviceId} ignored: ${this.calls.size} calls already`);
      return;
    }
    const call = this.blank(deviceId, this.centerLeg(deviceId), null);
    this.calls.set(call.callId, call);
    this.byDevice.set(deviceId, call);
    void this.route(call);
  }

  /** Терминал снял вызов «Центра»: посетитель ушёл или ~60 с без ответа. */
  cancelCenter(deviceId: string): void {
    const call = this.byDevice.get(deviceId);
    if (call?.origin === 'center') this.onVisitor(call, 'cancel');
  }

  /** Отбой — команда в очереди; ошибка в лог: терминал сам кончит разговор по `talkTime`. */
  private centerLeg(deviceId: string): CallLeg {
    return {
      ringing: () => undefined,
      reject: () => undefined,
      hangUp: () => {
        void this.talks.callSignal(deviceId, 'hangUp').catch((error: unknown) => {
          this.logger.warn(`Intercom center call on device ${deviceId}: hangUp failed: ${safeError(error)}`);
        });
      },
    };
  }

  /** «У меня»: адресат больше не видит звонок. Отклонили все, кто сейчас в сети — пропущенный, терминалу отказа нет. */
  async decline(callId: string, user: User): Promise<void> {
    const call = this.requireSeen(callId, user.id);
    call.declinedBy.add(user.id);
    this.closeMediaOf(call, user.id);
    if (call.phase === 'ringing' && this.everyoneOnlineDeclined(call)) {
      await this.miss(call, 'allDeclined', true);
      return;
    }
    this.notify(call);
  }

  /** Трубку кладёт только тот, кто ответил. */
  async hangUp(callId: string, user: User): Promise<void> {
    const call = this.calls.get(callId);
    if (!call || call.phase !== 'talking' || call.answeredBy?.id !== user.id) {
      throw new AppException('intercom.callNotFound');
    }
    call.phase = 'closing';
    call.transport.hangUp();
    try {
      if (call.talkId) await this.talks.stop(call.talkId, user.id);
    } finally {
      await this.finishEnded(call, 'operator');
    }
  }

  /**
   * Дверь терминала этого вызова — только пока идёт разговор. Ответивший с флагом
   * номера или любой с `devices.control`. Постороннему — 404, как будто вызова нет.
   */
  async door(callId: string, user: User): Promise<void> {
    const call = this.calls.get(callId);
    if (!call || call.phase !== 'talking') throw new AppException('intercom.callNotFound');
    const control = await this.permissions.has(user, 'devices.control');
    if (!this.isRecipient(call, user.id) && !control) throw new AppException('intercom.callNotFound');
    if (!((call.answeredBy?.id === user.id && call.canOpenDoor) || control)) {
      throw new AppException('intercom.doorNotAllowed');
    }
    await this.control.door(call.deviceId, 'open', user);
    await this.writeDoor(call, user);
  }

  /** Поток видео вызова. До ответа `hearsAudio` ложен: превью без звука. После чужого ответа — 404. */
  prepareMedia(callId: string, user: User): { deviceId: string; hearsAudio: () => boolean } {
    const call = this.requireSeen(callId, user.id);
    if (call.answeredBy && call.answeredBy.id !== user.id) throw new AppException('intercom.callNotFound');
    return {
      deviceId: call.deviceId,
      hearsAudio: () => {
        const current = this.calls.get(callId);
        return current?.phase === 'talking' && current.answeredBy?.id === user.id;
      },
    };
  }

  /**
   * Поток уже открыт. Вызов за это время мог кончиться — тогда `close` сразу,
   * чтобы зритель не остался в хабе.
   */
  trackMedia(callId: string, userId: string, viewerId: string, close: () => void): void {
    const call = this.calls.get(callId);
    if (!call || !this.sees(call, userId) || (call.answeredBy !== null && call.answeredBy.id !== userId)) {
      close();
      return;
    }
    call.media.set(viewerId, { userId, close });
  }

  /** Клиент закрыл соединение первым: функцию закрытия больше не зовём. */
  releaseMedia(callId: string, viewerId: string): void {
    this.calls.get(callId)?.media.delete(viewerId);
  }

  /** Вызовы и их таймеры ожидания — для тестов на утечку. */
  get state(): { calls: number; timers: number } {
    let timers = 0;
    for (const call of this.calls.values()) if (call.timer) timers += 1;
    return { calls: this.calls.size, timers };
  }

  private accept(incoming: SipIncomingCall): void {
    if (this.stopped) {
      incoming.reject(480);
      return;
    }
    // Свой второй INVITE — 486, даже если общий предел уже выбран: это не «сервер переполнен».
    if (this.byDevice.has(incoming.deviceId)) {
      incoming.reject(486);
      return;
    }
    if (this.calls.size >= this.limit()) {
      incoming.reject(503);
      return;
    }
    // 488 до резерва портов: нет ни PCMU, ни PCMA — сокеты не занимаем.
    if (!planSdpAnswer(incoming.offer)) {
      incoming.reject(488);
      return;
    }
    const rtp = this.sipMedia.reserve();
    if (!rtp) {
      incoming.reject(503);
      return;
    }
    const call = this.blank(incoming.deviceId, incoming, incoming);
    call.rtp = rtp;
    this.calls.set(call.callId, call);
    this.byDevice.set(incoming.deviceId, call);
    incoming.on('cancelled', () => this.onVisitor(call, 'cancel'));
    incoming.on('ended', (reason) => {
      if (reason === 'local') return;
      this.onVisitor(call, reason === 'timeout' ? 'timeout' : 'remote');
    });
    this.openMedia(call);
    void this.route(call);
  }

  /** Сокеты вне транзакции. Снятый за время bind вызов сокеты не оставляет. */
  private openMedia(call: CallEntry): void {
    const rtp = call.rtp;
    const sip = call.sip;
    if (!rtp || !sip) return;
    const ip = this.config.intercomSipAdvertisedHost ?? sipContactHost(this.station.bindAddress, sip.remoteAddress);
    call.mediaReady = this.sipMedia
      .open(rtp, {
        deviceId: call.deviceId,
        offer: sip.offer,
        remoteAddress: sip.remoteAddress,
        ip,
        bindHost: this.station.bindAddress,
        onLost: () => this.onMediaLost(call),
      })
      .then((media) => {
        if (!media || call.phase === 'done') {
          media?.close();
          return null;
        }
        return media;
      });
  }

  /** 10 с без RTP — та же трубка, что по тишине оператора, с причиной потери связи. */
  private onMediaLost(call: CallEntry): void {
    if (this.stopped || call.phase !== 'talking' || !call.talkId || !call.answeredBy) return;
    void this.talks.endTalk(call.talkId, 'mediaLost');
  }

  /** Фазу меняет и отмена, пока метод ждёт. Прямое сравнение после проверки сужает тип и врёт. */
  private phaseOf(call: CallEntry): Phase {
    return call.phase;
  }

  private blank(deviceId: string, transport: CallLeg, sip: SipIncomingCall | null): CallEntry {
    return {
      callId: randomBytes(16).toString('hex'),
      origin: sip ? 'sip' : 'center',
      deviceId,
      deviceName: '',
      placement: null,
      numberId: null,
      numberValue: '',
      numberName: '',
      canOpenDoor: false,
      recipients: new Map(),
      startedAt: Date.now(),
      ringingAt: 0,
      talkingAt: null,
      answeredBy: null,
      declinedBy: new Set(),
      hidden: new Set(),
      transport,
      sip,
      phase: 'routing',
      visitorGone: false,
      missed: false,
      endedJournal: false,
      transportAnswered: false,
      talkId: null,
      timer: null,
      media: new Map(),
      rtp: null,
      mediaReady: Promise.resolve(null),
      snapshot: null,
    };
  }

  private async route(call: CallEntry): Promise<void> {
    try {
      if (this.settings.admitDelayMs > 0) await Bun.sleep(this.settings.admitDelayMs);
      if (this.stopped || call.phase === 'done') return;
      const allowed = call.sip ? await this.lookup(call, call.sip) : await this.lookupCenter(call);
      if (this.stopped || this.phaseOf(call) === 'done') return;
      if (call.visitorGone) {
        if (allowed) await this.miss(call, 'cancelled', false);
        else this.drop(call);
        return;
      }
      if (!allowed) {
        call.transport.reject(404);
        this.drop(call);
        return;
      }
      call.transport.ringing();
      call.ringingAt = Date.now();
      call.snapshot = this.snapshots.take(call.deviceId);
      this.armRing(call);
      // Никого нет в сети — решение заказчика: в рассылку только «Пропущенный», без «Вызова» перед ним.
      if (this.onlineIds(call).length === 0) {
        await this.miss(call, 'unavailable', true);
        return;
      }
      call.phase = 'ringing';
      this.domainEvents.emit('intercom.callStateChanged', {
        ...this.stateBase(call, new Date(call.ringingAt)),
        state: 'ringing',
        snapshot: call.snapshot,
      });
      this.ringNotify(call);
    } catch (error) {
      this.logger.error(`Intercom call ${call.callId}: route failed: ${error instanceof Error ? error.message : String(error)}`);
      if (call.phase !== 'done' && !call.visitorGone) {
        try {
          call.transport.reject(500);
        } catch {
          // транзакция уже закрыта
        }
      }
      this.drop(call);
    }
  }

  /** Номер есть и его можно набрать с этого терминала. Иначе оба случая — 404, их не различаем. */
  private async lookup(call: CallEntry, sip: SipIncomingCall): Promise<boolean> {
    const dialed = sip.dialed.trim();
    if (!/^[1-9][0-9]{0,3}$/.test(dialed)) return false;
    const number = await this.prisma.intercomNumber.findUnique({ where: { number: dialed }, select: NUMBER_SELECT });
    if (!number) return false;
    const allowed = await this.prisma.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`SELECT id FROM (${numbersAllowedOn(call.deviceId)}) AS allowed WHERE id = ${number.id}::uuid`,
    );
    if (allowed.length === 0) return false;
    if (!(await this.fillDevice(call))) return false;
    this.fillNumber(call, number);
    return true;
  }

  /**
   * Номер «Центра»: строка терминала, если есть (`null` в ней — «не назначен»), иначе
   * общая настройка (шаг 211). Область номера (`numbersAllowedOn`) не проверяется:
   * номер выбран для «Центра» явно. Номера нет — вызов без адресатов, то есть
   * пропущенный `unavailable`. `false` — только если терминала нет.
   */
  private async lookupCenter(call: CallEntry): Promise<boolean> {
    if (!(await this.fillDevice(call))) return false;
    const own = await this.numbers.findDeviceCenter(this.prisma, call.deviceId);
    const numberId = own !== undefined ? own : (await this.numbers.findSettings(this.prisma)).centerNumberId;
    const number = numberId
      ? await this.prisma.intercomNumber.findUnique({ where: { id: numberId }, select: NUMBER_SELECT })
      : null;
    if (number) this.fillNumber(call, number);
    else call.recipients.clear();
    return true;
  }

  private fillNumber(call: CallEntry, number: Prisma.IntercomNumberGetPayload<{ select: typeof NUMBER_SELECT }>): void {
    call.numberId = number.id;
    call.numberValue = number.number;
    call.numberName = number.name;
    call.canOpenDoor = number.canOpenDoor;
    call.recipients.clear();
    for (const row of number.recipients) {
      if (!row.user.isActive) continue;
      call.recipients.set(row.user.id, row.user.displayName);
    }
  }

  private async fillDevice(call: CallEntry): Promise<boolean> {
    const device = await this.prisma.device.findUnique({
      where: { id: call.deviceId },
      select: {
        name: true,
        terminalDirection: true,
        buttonDirection: true,
        territory: { select: { id: true, name: true, deletedAt: true } },
        outerTerritory: { select: { id: true, name: true, deletedAt: true } },
      },
    });
    if (!device) return false;
    call.deviceName = device.name;
    call.placement = toPlacement(device);
    return true;
  }

  private onVisitor(call: CallEntry, kind: 'cancel' | 'remote' | 'timeout'): void {
    if (this.stopped || call.phase === 'done' || call.phase === 'closing') return;
    call.visitorGone = true;
    if (call.phase === 'routing') return;
    if (call.phase === 'lingering') {
      this.drop(call);
      return;
    }
    if (call.phase === 'talking' || call.transportAnswered) {
      call.phase = 'closing';
      if (kind !== 'remote') call.transport.hangUp();
      if (call.talkId && call.answeredBy) void this.talks.stop(call.talkId, call.answeredBy.id).catch(() => undefined);
      void this.finishEnded(call, kind === 'timeout' ? 'timeout' : 'visitor');
      return;
    }
    const reason: IntercomCallMissReason =
      kind === 'cancel' && Date.now() - call.startedAt >= NO_ANSWER_CANCEL_MS ? 'noAnswer' : 'cancelled';
    void this.miss(call, reason, false);
  }

  private onTalkEnded(talkId: string, _userId: string, reason: IntercomTalkEndReason): void {
    if (this.stopped) return;
    const call = this.byTalk.get(talkId);
    if (!call || call.phase !== 'talking') return;
    call.phase = 'closing';
    call.transport.hangUp();
    void this.finishEnded(call, reason);
  }

  private hide(userId: string): void {
    for (const call of this.calls.values()) {
      if (!call.recipients.has(userId) || call.hidden.has(userId)) continue;
      call.hidden.add(userId);
      this.closeMediaOf(call, userId);
      if (call.phase === 'answering' && !call.transportAnswered && call.answeredBy?.id === userId) {
        call.phase = 'ringing';
        call.answeredBy = null;
      }
      this.notify(call);
    }
  }

  /** `linger` — журнал уже написан, диалог ждёт CANCEL терминала и занимает лимит. */
  private async miss(call: CallEntry, reason: IntercomCallMissReason, linger: boolean): Promise<void> {
    if (call.missed || call.phase === 'done' || call.phase === 'closing') return;
    call.missed = true;
    call.phase = linger ? 'lingering' : 'done';
    this.closeAllMedia(call);
    if (!linger) this.clearRing(call);
    try {
      const written = await this.writeMiss(call, reason);
      this.domainEvents.emit('intercom.callStateChanged', {
        ...this.stateBase(call, new Date()),
        state: 'missed',
        ...written,
      });
    } catch (error) {
      this.logger.warn(`Intercom call ${call.callId}: miss journal failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    this.notify(call);
    if (!linger) this.drop(call);
  }

  private async finishEnded(call: CallEntry, reason: string): Promise<void> {
    if (call.endedJournal || call.phase === 'done') return;
    call.endedJournal = true;
    call.phase = 'done';
    this.closeAllMedia(call);
    this.clearRing(call);
    const seconds = (Date.now() - (call.talkingAt ?? call.startedAt)) / 1_000;
    try {
      await this.writeEnded(call, reason, seconds);
    } catch (error) {
      this.logger.warn(`Intercom call ${call.callId}: end journal failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    this.domainEvents.emit('intercom.callStateChanged', { ...this.stateBase(call, new Date()), state: 'ended' });
    this.notify(call);
    this.drop(call);
  }

  private abandon(call: CallEntry): void {
    this.clearRing(call);
    const talking = call.phase === 'talking' || call.transportAnswered;
    try {
      if (talking) call.transport.hangUp();
      else if (call.phase !== 'done') call.transport.reject(480);
    } catch {
      // сокет станции уже закрыт
    }
    if (talking && !call.endedJournal) {
      call.endedJournal = true;
      const seconds = (Date.now() - (call.talkingAt ?? call.startedAt)) / 1_000;
      void this.writeEnded(call, 'shutdown', seconds).catch(() => undefined);
    }
    this.drop(call);
  }

  private armRing(call: CallEntry): void {
    this.clearRing(call);
    const timer = setTimeout(() => {
      call.timer = null;
      if (call.phase === 'lingering') {
        // CANCEL так и не пришёл: освободить транзакцию. Второй пропущенный не пишем.
        try {
          call.transport.reject(408);
        } catch {
          // транзакция уже закрыта
        }
        this.drop(call);
        return;
      }
      if (call.phase !== 'ringing' && call.phase !== 'answering') return;
      try {
        call.transport.reject(408);
      } catch {
        // транзакция уже закрыта
      }
      void this.miss(call, 'noAnswer', false);
    }, this.settings.ringTimeoutMs);
    timer.unref?.();
    call.timer = timer;
  }

  private clearRing(call: CallEntry): void {
    if (!call.timer) return;
    clearTimeout(call.timer);
    call.timer = null;
  }

  private drop(call: CallEntry): void {
    this.clearRing(call);
    call.snapshot = null;
    this.closeAllMedia(call);
    call.phase = 'done';
    if (this.calls.get(call.callId) === call) this.calls.delete(call.callId);
    if (this.byDevice.get(call.deviceId) === call) this.byDevice.delete(call.deviceId);
    if (call.talkId !== null && this.byTalk.get(call.talkId) === call) this.byTalk.delete(call.talkId);
    const rtp = call.rtp;
    call.rtp = null;
    rtp?.release();
  }

  private closeMediaOf(call: CallEntry, userId: string): void {
    for (const [viewerId, watch] of [...call.media]) {
      if (watch.userId !== userId) continue;
      call.media.delete(viewerId);
      this.invokeClose(watch);
    }
  }

  /** `keepUserId` — чей поток оставить (ответивший). `null` — закрыть все. */
  private closeMediaExcept(call: CallEntry, keepUserId: string | null): void {
    for (const [viewerId, watch] of [...call.media]) {
      if (keepUserId !== null && watch.userId === keepUserId) continue;
      call.media.delete(viewerId);
      this.invokeClose(watch);
    }
  }

  private closeAllMedia(call: CallEntry): void {
    this.closeMediaExcept(call, null);
  }

  private invokeClose(watch: CallMediaWatch): void {
    try {
      watch.close();
    } catch {
      // соединение уже закрыто
    }
  }

  private revertAnswering(call: CallEntry): void {
    if (call.phase !== 'answering') return;
    call.phase = 'ringing';
    call.answeredBy = null;
    call.transportAnswered = false;
    this.notify(call);
  }

  private ringNotify(call: CallEntry): void {
    const userIds = this.audience(call);
    if (userIds.length === 0) return;
    this.sse.sendTransientToUsers('intercom.callForMe', { callId: call.callId }, userIds);
  }

  private notify(call: CallEntry): void {
    const userIds = this.audience(call);
    if (userIds.length === 0) return;
    this.transientEvents.publish({ type: 'intercom.callForMe', callId: call.callId, userIds });
  }

  private audience(call: CallEntry): string[] {
    return [...call.recipients.keys()].filter((id) => !call.hidden.has(id));
  }

  private onlineIds(call: CallEntry): string[] {
    const ids: string[] = [];
    for (const id of call.recipients.keys()) {
      if (call.hidden.has(id)) continue;
      if (this.sse.connectionsOf(id).length > 0) ids.push(id);
    }
    return ids;
  }

  private everyoneOnlineDeclined(call: CallEntry): boolean {
    const online = this.onlineIds(call);
    return online.length > 0 && online.every((id) => call.declinedBy.has(id));
  }

  private isRecipient(call: CallEntry, userId: string): boolean {
    return call.recipients.has(userId) && !call.hidden.has(userId);
  }

  private sees(call: CallEntry, userId: string): boolean {
    return this.isRecipient(call, userId) && !call.declinedBy.has(userId) && LIVE_PHASES.has(call.phase);
  }

  private requireSeen(callId: string, userId: string): CallEntry {
    const call = this.calls.get(callId);
    if (!call || !this.sees(call, userId)) throw new AppException('intercom.callNotFound');
    return call;
  }

  private unavailable(call: CallEntry): AppException {
    return new AppException('intercom.deviceUnavailable', {
      name: call.deviceName,
      deviceId: call.deviceId,
      state: UI_MESSAGES.devices.states.offline,
    });
  }

  private limit(): number {
    return this.config.memoryProfile.intercomCalls;
  }

  private toView(call: CallEntry): IncomingCallView {
    const from = call.ringingAt || call.startedAt;
    return {
      callId: call.callId,
      device: { id: call.deviceId, name: call.deviceName, placement: call.placement },
      number: { number: call.numberValue, name: call.numberName, canOpenDoor: call.canOpenDoor },
      state: call.phase as IntercomCallState,
      ringingSeconds: Math.max(0, Math.round((Date.now() - from) / 1_000)),
      answeredBy: call.answeredBy ? { id: call.answeredBy.id, name: call.answeredBy.name } : null,
      recipientCount: this.audience(call).filter((id) => !call.declinedBy.has(id)).length,
    };
  }

  private actorOf(call: CallEntry): { id: string; login: string; displayName: string } | null {
    if (!call.answeredBy) return null;
    return { id: call.answeredBy.id, login: call.answeredBy.login, displayName: call.answeredBy.name };
  }

  private whoHungUp(call: CallEntry, reason: string): string {
    if (reason === 'visitor') return UI_MESSAGES.intercom.callHungUpByVisitor;
    if (reason === 'timeout') return UI_MESSAGES.intercom.callHungUpByTimeout;
    if (reason === 'operator') return UI_MESSAGES.intercom.callHungUpByOperator(call.answeredBy?.name ?? '');
    if (isTalkEndReason(reason)) return UI_MESSAGES.intercom.talkEndReasons[reason];
    return UI_MESSAGES.intercom.callHungUpByVisitor;
  }

  private async writeAnswered(call: CallEntry): Promise<void> {
    const waited = (Date.now() - (call.ringingAt || call.startedAt)) / 1_000;
    await this.journal({
      type: 'intercom.callAnswered',
      actor: this.actorOf(call),
      target: { device: { id: call.deviceId, name: call.deviceName } },
      params: {
        device: call.deviceName,
        number: call.numberValue,
        name: call.numberName,
        who: call.answeredBy?.name ?? '',
        waited: UI_MESSAGES.intercom.talkDuration(waited),
        userId: call.answeredBy?.id ?? '',
      },
    });
  }

  private async writeEnded(call: CallEntry, reason: string, seconds: number): Promise<void> {
    await this.journal({
      type: 'intercom.callEnded',
      actor: this.actorOf(call),
      target: { device: { id: call.deviceId, name: call.deviceName } },
      params: {
        device: call.deviceName,
        number: call.numberValue,
        name: call.numberName,
        duration: UI_MESSAGES.intercom.talkDuration(seconds),
        who: this.whoHungUp(call, reason),
      },
    });
  }

  /**
   * Журнал и строка `intercom_missed_calls` — одной транзакцией (шаг 217). Снимок
   * ждётся не дольше срока снятия и пишется в файл до транзакции: диск — не БД.
   * Время и длительность — до ожидания снимка.
   */
  private async writeMiss(
    call: CallEntry,
    reason: IntercomCallMissReason,
  ): Promise<{ missedCallId: string; occurredAt: Date; ringSeconds: number; hasSnapshot: boolean }> {
    const pending = call.snapshot;
    call.snapshot = null;
    const id = randomUUID();
    const occurredAt = new Date(call.startedAt);
    const ringSeconds = Math.min(32_767, Math.max(0, Math.round((Date.now() - (call.ringingAt || call.startedAt)) / 1_000)));
    const recipientIds = this.audience(call);
    const names = [...call.recipients.values()];
    const jpeg = pending ? await pending : null;
    const hasSnapshot = jpeg ? await this.snapshotStore.save(id, occurredAt, jpeg) : false;
    await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      await this.audit.write(tx, {
        type: 'intercom.callMissed',
        actor: null,
        target: { device: { id: call.deviceId, name: call.deviceName }, intercomMissedCall: { id } },
        params: {
          device: call.deviceName,
          number: call.numberValue,
          name: call.numberName,
          reason: UI_MESSAGES.intercom.callMissReasons[reason],
          recipients: names.length > 0 ? names.join(', ') : UI_MESSAGES.intercom.callNoRecipients,
          recipientIds: [...call.recipients.keys()].join(','),
          missedCallId: id,
        },
      });
      await this.missedCalls.insert(tx, {
        id,
        occurredAt,
        deviceId: call.deviceId,
        deviceName: call.deviceName,
        numberId: call.numberId,
        number: call.numberValue,
        numberName: call.numberName,
        origin: call.origin,
        reason,
        ringSeconds,
        hasSnapshot,
        recipientIds,
      });
      return { result: undefined };
    });
    return { missedCallId: id, occurredAt, ringSeconds, hasSnapshot };
  }

  /** Общие поля `intercom.callStateChanged`: снимок имён вызова на момент состояния. */
  private stateBase(call: CallEntry, at: Date) {
    return {
      callId: call.callId,
      deviceId: call.deviceId,
      deviceName: call.deviceName,
      numberId: call.numberId,
      numberValue: call.numberValue,
      numberName: call.numberName,
      at,
    };
  }

  private async writeDoor(call: CallEntry, user: User): Promise<void> {
    await this.journal({
      type: 'intercom.callDoorOpened',
      actor: { id: user.id, login: user.login, displayName: user.displayName },
      target: { device: { id: call.deviceId, name: call.deviceName } },
      params: { number: call.numberValue, who: user.displayName, userId: user.id },
    });
  }

  private async journal(entry: AuditWriteInput): Promise<void> {
    await withDomainEvents(this.prisma, this.domainEvents, this.outbox, async (tx) => {
      await this.audit.write(tx, entry);
      return { result: undefined };
    });
  }
}

/** Текст ошибки без тел: `IsapiError` и `AppException` их не несут. */
function safeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isTalkEndReason(reason: string): reason is IntercomTalkEndReason {
  return (INTERCOM_TALK_END_REASONS as readonly string[]).includes(reason);
}

function toPlacement(device: {
  terminalDirection: string | null;
  buttonDirection: string | null;
  territory: { id: number; name: string; deletedAt: Date | null } | null;
  outerTerritory: { id: number; name: string; deletedAt: Date | null } | null;
}): DevicePlacement | null {
  if (!device.territory) return null;
  return {
    territory: { id: device.territory.id, name: device.territory.name, deleted: device.territory.deletedAt !== null },
    outer: device.outerTerritory
      ? { id: device.outerTerritory.id, name: device.outerTerritory.name, deleted: device.outerTerritory.deletedAt !== null }
      : null,
    terminalDirection: device.terminalDirection as PlacementDirection | null,
    buttonDirection: device.buttonDirection as PlacementDirection | null,
  };
}
